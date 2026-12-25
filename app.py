"""Seat Alert. Double-click "Start Seat Alert.bat"."""
import base64
import ctypes
import queue
import sys
import threading
import tkinter as tk
import webbrowser
import winsound
from datetime import date, datetime
from tkinter import messagebox, ttk

import win32crypt

import notify
import watch
from watch import CLASSES, EVERY, Problem, Trip, Usage, Watcher

BG, PANEL, INK, SOFT, ACCENT, WARN, GOOD = "#16181d", "#20232b", "#eceef2", "#9aa1ae", "#6ea8fe", "#f2c14e", "#5fd6b4"
EDGE, PLAIN = "#3a404d", "#343a46"


def lock(text: str) -> str:
    """Encrypts the key so that only your Windows account on this PC can read it."""
    return base64.b64encode(win32crypt.CryptProtectData(text.encode(), None, None, None, None, 0)).decode()


def unlock(text: str) -> str:
    try:
        return win32crypt.CryptUnprotectData(base64.b64decode(text), None, None, None, 0)[1].decode()
    except Exception:                 # nothing saved, or saved by another account
        return ""


def read_day(text: str) -> str:
    for form in ("%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(text.strip(), form).date().isoformat()
        except ValueError:
            pass
    raise Problem("Write the date like 05/01/2027 (day/month/year).")


def read_time(text: str) -> str:
    for form in ("%H:%M", "%H.%M", "%I:%M %p", "%I:%M%p"):
        try:
            return datetime.strptime(text.strip().upper(), form).strftime("%H:%M")
        except ValueError:
            pass
    raise Problem("Write the time like 14:05 or 2:05 PM.")


class App:
    def __init__(self):
        self.events, self.watcher, self.saved = queue.Queue(), None, watch.load()
        self.usage = Usage()
        self.root = r = tk.Tk()
        r.title("Seat Alert")
        r.configure(bg=BG, padx=20, pady=16)
        r.resizable(False, False)
        style = ttk.Style(r)
        style.theme_use("clam")
        style.configure("TCombobox", fieldbackground=PANEL, background=PLAIN, foreground=INK, arrowcolor=INK, bordercolor=EDGE, lightcolor=PANEL, darkcolor=PANEL)
        style.map("TCombobox", fieldbackground=[("readonly", PANEL)], foreground=[("readonly", INK)], selectbackground=[("readonly", PANEL)],
                  selectforeground=[("readonly", INK)])
        r.option_add("*TCombobox*Listbox.background", PANEL)
        r.option_add("*TCombobox*Listbox.foreground", INK)
        self._form()
        self._phone()
        self._key()
        self._bottom()
        self._show_state()
        r.protocol("WM_DELETE_WINDOW", self._quit)
        self._poll()

    # ---------- the parts of the window ----------
    def _form(self):
        t = self.saved.get("trip", {})
        day = t.get("day", "")
        first = {"start": t.get("start", ""), "end": t.get("end", ""), "train": t.get("train", ""), "leaves": t.get("leaves", ""),
                 "day": f"{date.fromisoformat(day):%d/%m/%Y}" if day else f"{date.today():%d/%m/%Y}"}
        self.vars = {k: tk.StringVar(self.root, v) for k, v in first.items()}
        row = self._row(0)
        for i, (key, label, width) in enumerate((("train", "Train number", 9), ("start", "From (station code)", 9), ("end", "To (station code)", 9),
                                                 ("day", "Date you board", 11), ("leaves", "Leaves your station at", 9))):
            self._label(row, label).grid(row=0, column=i, sticky="w", padx=(0, 14))
            self._entry(row, self.vars[key], width).grid(row=1, column=i, sticky="w", padx=(0, 14), ipady=4)
        row = self._row(1)
        self._label(row, "Classes to watch").pack(side="left", padx=(0, 10))
        self.classes = {c: tk.BooleanVar(self.root, c in t.get("classes", ("SL", "3A"))) for c in CLASSES}
        for c, var in self.classes.items():
            self._tick(row, c, var).pack(side="left", padx=(0, 6))
        row = self._row(2)
        self.people = tk.StringVar(self.root, str(t.get("people", 1)))
        self.every = tk.StringVar(self.root, str(t.get("every", 15)))
        self.begin_now = tk.BooleanVar(self.root, t.get("now", False))
        self._label(row, "Tell me if there are at least").pack(side="left", padx=(0, 8))
        self._pick(row, self.people, range(1, 7), 3).pack(side="left")
        self._label(row, "seats.   Check every").pack(side="left", padx=8)
        self._pick(row, self.every, EVERY, 4).pack(side="left")
        self._label(row, "minutes").pack(side="left", padx=8)
        row = self._row(3, 6)
        self._tick(row, "Start checking now, instead of when the chart is due", self.begin_now).pack(side="left")
        self.plan = tk.Label(self.root, bg=BG, fg=SOFT, font=("Segoe UI", 9), anchor="w", justify="left", wraplength=640)
        self.plan.grid(row=4, column=0, sticky="w", pady=(8, 0))
        for var in (*self.vars.values(), *self.classes.values(), self.people, self.every, self.begin_now):
            var.trace_add("write", lambda *_: self._show_plan())

    def _phone(self):
        self.topic = self.saved.get("topic") or notify.new_topic()
        self.phone = tk.BooleanVar(self.root, self.saved.get("phone", False))
        box = self._box(5)
        self._tick(box, "Also alert my phone", self.phone, PANEL, self._phone_changed).grid(row=0, column=0, columnspan=3, sticky="w")
        self.phone_help = tk.Frame(box, bg=PANEL)
        tk.Label(self.phone_help, bg=PANEL, fg=SOFT, font=("Segoe UI", 9), justify="left", wraplength=600, anchor="w", text=(
            "1. Install the free app \"ntfy\" from the Play Store or App Store.\n2. In it, tap + and subscribe to the name below. No account is needed.\n"
            "The train, route and seat count then go through ntfy.sh, a free public service. Anyone who knows this name can read them, so keep it to yourself.")
        ).grid(row=0, column=0, columnspan=3, sticky="w", pady=(4, 8))
        name = tk.Entry(self.phone_help, width=36, font=("Consolas", 11), relief="flat", readonlybackground=BG, fg=INK, highlightthickness=1, highlightbackground=EDGE)
        name.insert(0, self.topic)
        name.configure(state="readonly")
        name.grid(row=1, column=0, ipady=4, sticky="w")
        self._button(self.phone_help, "Copy", self._copy, PLAIN, INK).grid(row=1, column=1, padx=8)
        if self.phone.get():
            self.phone_help.grid(row=1, column=0, sticky="w")

    def _key(self):
        self.key = unlock(self.saved.get("key", ""))
        self.key_box = box = self._box(6)
        self.key_text = tk.Label(box, bg=PANEL, fg=INK, font=("Segoe UI", 10), anchor="w", justify="left", wraplength=600)
        self.key_text.grid(row=0, column=0, columnspan=3, sticky="w")
        self.key_entry = self._entry(box, tk.StringVar(self.root), 40)
        self.key_entry.configure(show="•", bg=BG)
        self.key_save = self._button(box, "Save key", self._save_key, PLAIN, INK)
        self.key_get = self._button(box, "Get a key", lambda: webbrowser.open("https://railkit.in"), PANEL, ACCENT)
        self.key_change = self._button(box, "Change", lambda: self._show_key(True), PANEL, ACCENT)
        self.allowed = tk.StringVar(self.root, str(self.saved.get("allowed", 50)))
        self.allowed.trace_add("write", lambda *_: self._show_plan())
        row = tk.Frame(box, bg=PANEL)
        row.grid(row=2, column=0, columnspan=3, sticky="w", pady=(8, 0))
        self._label(row, "My plan allows", PANEL).pack(side="left")
        limit = self._entry(row, self.allowed, 7)
        limit.configure(bg=BG)
        limit.pack(side="left", padx=8, ipady=2)
        self._label(row, "checks a month", PANEL).pack(side="left")
        self._show_key(not self.key)

    def _bottom(self):
        row = self._row(7, 16)
        self.go = self._button(row, "Start watching", self._press, ACCENT, "#0c1220")
        self.go.pack(side="left")
        self._button(row, "Send a test alert", self._test, PLAIN, INK).pack(side="left", padx=8)
        self.state = tk.Label(self.root, bg=BG, fg=SOFT, font=("Segoe UI Semibold", 10), anchor="w", justify="left", wraplength=640)
        self.state.grid(row=8, column=0, sticky="w", pady=(12, 6))
        self.log = tk.Text(self.root, height=9, width=74, wrap="word", bg=PANEL, fg=INK, font=("Segoe UI", 10), relief="flat", padx=12, pady=10,
                           state="disabled", highlightthickness=0, cursor="arrow", spacing3=3)
        self.log.grid(row=9, column=0, sticky="ew")
        self.log.tag_configure("seats", foreground=GOOD, font=("Segoe UI Semibold", 11))
        self.log.tag_configure("problem", foreground=WARN)

    # ---------- small pieces ----------
    def _row(self, n, gap=12):
        f = tk.Frame(self.root, bg=BG)
        f.grid(row=n, column=0, sticky="w", pady=(0 if n == 0 else gap, 0))
        return f

    def _box(self, n):
        f = tk.Frame(self.root, bg=PANEL, padx=14, pady=10)
        f.grid(row=n, column=0, sticky="ew", pady=(14 if n == 5 else 8, 0))
        return f

    def _label(self, parent, text, bg=BG):
        return tk.Label(parent, text=text, bg=bg, fg=SOFT, font=("Segoe UI", 9))

    def _entry(self, parent, var, width):
        e = tk.Entry(parent, textvariable=var, width=width, bg=PANEL, fg=INK, insertbackground=INK, relief="flat", font=("Segoe UI", 11),
                     highlightthickness=1, highlightbackground=EDGE, highlightcolor=ACCENT, disabledbackground=BG, disabledforeground=SOFT)
        e.var = var
        return e

    def _pick(self, parent, var, values, width):
        return ttk.Combobox(parent, textvariable=var, values=[str(v) for v in values], width=width, state="readonly", font=("Segoe UI", 10))

    def _tick(self, parent, text, var, bg=BG, command=None):
        return tk.Checkbutton(parent, text=text, variable=var, command=command, bg=bg, fg=INK, selectcolor=BG if bg == PANEL else PANEL, activebackground=bg,
                              activeforeground=INK, font=("Segoe UI", 10), borderwidth=0, highlightthickness=0)

    def _button(self, parent, text, command, bg, fg):
        return tk.Button(parent, text=text, command=command, bg=bg, fg=fg, activebackground=bg, activeforeground=fg, relief="flat",
                         font=("Segoe UI Semibold", 10), padx=14, pady=5, cursor="hand2", borderwidth=0)

    def _write(self, text, tag=""):
        self.log.configure(state="normal")
        self.log.insert("end", f"{datetime.now():%I:%M %p}  {text}\n", tag)
        self.log.configure(state="disabled")
        self.log.see("end")

    # ---------- what you can do ----------
    def trip(self) -> Trip:
        v = {k: x.get().strip() for k, x in self.vars.items()}
        t = Trip(v["start"].upper(), v["end"].upper(), read_day(v["day"]), read_time(v["leaves"]), v["train"],
                 [c for c, x in self.classes.items() if x.get()], int(self.people.get()), int(self.every.get()), self.begin_now.get())
        t.check()
        return t

    def _allowed(self) -> int:
        text = self.allowed.get().strip()
        if not text.isdigit() or not int(text):
            raise Problem("Type how many checks your RailKit plan allows a month. The free plan allows 50.")
        return int(text)

    def _show_plan(self):
        """What this will use, worked out while you type."""
        try:
            t, left = self.trip(), max(0, self._allowed() - self.usage.used())
        except Problem:
            self.plan.configure(text="", fg=SOFT)
            return
        need, begins = t.checks_needed(), t.begins()
        when = "now" if begins <= datetime.now() else f"{begins:%a %d %b at %I:%M %p}, when the chart is due"
        short = need > left
        self.plan.configure(fg=WARN if short else SOFT, text=f"Starts {when}. About {need} check{'' if need == 1 else 's'} until the train leaves. You have {left} left this month."
                            + (" They will run out early, so check less often." if short else ""))

    def _show_key(self, editing: bool):
        for w in (self.key_entry, self.key_save, self.key_get, self.key_change):
            w.grid_forget()
        if editing:
            self.key_text.configure(text="RailKit key. RailKit is the service that looks up the seats. Sign up on their site, make a key and paste it here.")
            self.key_entry.grid(row=1, column=0, sticky="w", ipady=4, pady=(8, 0))
            self.key_save.grid(row=1, column=1, padx=8, pady=(8, 0))
            self.key_get.grid(row=1, column=2, pady=(8, 0))
        else:
            self.key_text.configure(text="RailKit key saved.")
            self.key_change.grid(row=0, column=2, sticky="e")

    def _save_key(self):
        key = self.key_entry.var.get().strip()
        if key:
            self.key = key
            self.key_entry.var.set("")
            self._remember()
            self._show_key(False)
            self._show_state()

    def _phone_changed(self):
        self.phone_help.grid(row=1, column=0, sticky="w") if self.phone.get() else self.phone_help.grid_forget()
        self._remember()

    def _copy(self):
        self.root.clipboard_clear()
        self.root.clipboard_append(self.topic)
        self._say("Copied. Paste it in the ntfy app.")

    def _remember(self, trip=None):
        self.saved.update(topic=self.topic, phone=self.phone.get(), key=lock(self.key) if self.key else "")
        if self.allowed.get().strip().isdigit():
            self.saved["allowed"] = int(self.allowed.get())
        if trip:
            self.saved["trip"] = watch.as_dict(trip)
        watch.save(self.saved)

    def _say(self, text, color=SOFT):
        self.state.configure(text=text, fg=color)

    def _show_state(self):
        self._show_plan()
        if not watch.ready():
            self._say("One step is missing: RailKit's package isn't installed. The README says how.", WARN)
        elif not self.key:
            self._say("Add your RailKit key to begin.", WARN)
        else:
            self._say("Ready.")

    def _press(self):
        if self.watcher:
            self.watcher.stop.set()
            self._say("Stopping")
            return
        try:
            trip, allowed = self.trip(), self._allowed()
            if not watch.ready():
                raise Problem("RailKit's package isn't installed yet. The README says how.")
            if not self.key:
                raise Problem("Add your RailKit key first.")
        except Problem as e:
            self._say(str(e), WARN)
            return
        self._remember(trip)
        key = self.key
        self.go.configure(text="Stop", bg=PLAIN, fg=INK, activebackground=PLAIN, activeforeground=INK)
        self._write(f"Watching {', '.join(trip.classes)} on {trip.title()}.")
        self.watcher = Watcher(trip, lambda t: watch.ask_railkit(t, key), self.usage, allowed, Events(self.events))
        self.watcher.begin()

    def _test(self):
        self._say("Sending a test alert")
        self._send("Seat Alert test", "This is a test. Real alerts look like this.", False, test=True)

    def _send(self, title, text, seats, test=False):
        """On another thread, because Windows and the phone service can take a few seconds."""
        phone = self.topic if self.phone.get() else ""

        def work():
            problems = [p for p in (notify.on_pc(title, text, seats), notify.on_phone(phone, title, text, seats) if phone else "") if p]
            for p in problems:
                self.events.put(("problem", (p,)))
            if test and not problems:
                self.events.put(("status", ("Test sent. " + ("Check this PC and your phone." if phone else "It should be in the corner of this screen."),)))
        threading.Thread(target=work, daemon=True).start()

    # ---------- news from the watcher ----------
    def _poll(self):
        try:
            while True:
                kind, value = self.events.get_nowait()
                getattr(self, "_on_" + kind)(*value)
        except queue.Empty:
            pass
        self.root.after(100, self._poll)

    def _on_status(self, text):
        self._say(text)

    def _on_log(self, text):
        self._write(text)
        self._show_plan()

    def _on_problem(self, text):
        self._write(text, "problem")
        self._say(text, WARN)

    def _on_alert(self, title, text, seats):
        self._write(f"{title}\n{text}", "seats" if seats else "problem")
        self._send(title, text, seats)
        winsound.PlaySound("SystemExclamation", winsound.SND_ALIAS | winsound.SND_ASYNC)
        if seats:                      # come to the front once, without staying on top of your other windows
            self.root.deiconify()
            self.root.attributes("-topmost", True)
            self.root.after(1500, lambda: self.root.attributes("-topmost", False))

    def _on_ended(self):
        self.watcher = None
        self.go.configure(text="Start watching", bg=ACCENT, fg="#0c1220", activebackground=ACCENT, activeforeground="#0c1220")
        self._write("Not watching any more.")
        self._show_state()

    def _quit(self):
        if self.watcher and not messagebox.askyesno("Seat Alert", "Closing this window stops the watch, and you won't be told about seats. Close it?"):
            return
        if self.watcher:
            self.watcher.stop.set()
        self._remember()
        self.root.destroy()


class Events:
    """Passes the watcher's news to the window's own thread."""

    def __init__(self, q): self.q = q
    def status(self, text): self.q.put(("status", (text,)))
    def log(self, text): self.q.put(("log", (text,)))
    def alert(self, title, text, seats): self.q.put(("alert", (title, text, seats)))
    def ended(self): self.q.put(("ended", ()))


def main():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    main.mutex = kernel.CreateMutexW(None, False, "SeatAlertWindow")
    if ctypes.get_last_error() == 183:
        messagebox.showinfo("Seat Alert", "Seat Alert is already open.")
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(notify.APP)
        notify.register()
    except OSError:
        pass                           # only the name on the notifications depends on this
    App().root.mainloop()


if __name__ == "__main__":
    sys.exit(main())
