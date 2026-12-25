"""Checks one train's seats through RailKit, and decides when there is something to tell you."""
import ctypes
import json
import os
import re
import shutil
import subprocess
import threading
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"              # your key, your trip and the number of checks used. Never share this folder.
CLASSES = ("SL", "3E", "3A", "2A", "1A", "2S", "CC", "EC")
EVERY = (2, 5, 10, 15, 30)        # minutes between checks


class Problem(Exception):
    """A check failed. The message is shown to you. `final` means that trying again won't help."""

    def __init__(self, message: str, final=False):
        super().__init__(message)
        self.final = final


# ---------- what you are waiting for ----------
@dataclass
class Trip:
    start: str                    # station codes, like NZM
    end: str
    day: str                      # the day you board, like 2027-01-05
    leaves: str                   # when the train leaves your station, like 14:05
    train: str
    classes: list = field(default_factory=lambda: ["SL", "3A"])
    people: int = 1               # only tell you if there are at least this many seats
    every: int = 15
    now: bool = False             # start checking now, not when the chart is due

    @property
    def departure(self) -> datetime:
        return datetime.fromisoformat(f"{self.day} {self.leaves}")

    def check(self) -> None:
        for name, code in (("From", self.start), ("To", self.end)):
            if not re.fullmatch(r"[A-Z]{1,5}", code):
                raise Problem(f"{name}: use the station's code, like NZM or GWL. It is on your ticket and in IRCTC's search.")
        if self.start == self.end:
            raise Problem("From and To are the same station.")
        if not re.fullmatch(r"\d{5}", self.train):
            raise Problem("The train number has 5 digits, like 12191.")
        if not self.classes or set(self.classes) - set(CLASSES):
            raise Problem("Tick at least one class.")
        if not 1 <= self.people <= 6:
            raise Problem("Choose 1 to 6 seats.")
        if self.departure <= datetime.now():
            raise Problem("That train has already left. Check the date and time.")

    def chart_due(self) -> datetime:
        """Current booking opens when the first chart is made: 8 PM the evening before for trains that
        leave from 05:01 to 14:00, and 10 hours before for the rest (Railway Board, December 2025)."""
        d = self.departure
        if (5, 0) < (d.hour, d.minute) <= (14, 0):
            return datetime(d.year, d.month, d.day, 20) - timedelta(days=1)
        return d - timedelta(hours=10)

    def begins(self) -> datetime:
        return datetime.now() if self.now else max(datetime.now(), self.chart_due())

    def checks_needed(self) -> int:
        return int((self.departure - self.begins()).total_seconds() // (self.every * 60)) + 1

    def title(self) -> str:
        return f"{self.train}, {self.start} to {self.end}, {self.departure:%d %b}, leaves {self.leaves}"


@dataclass(frozen=True)
class Seats:
    current: bool                 # True: IRCTC's "current booking", after the chart. False: ordinary booking
    count: int | None             # None if no number was given

    def __str__(self):
        n = "seats" if self.count is None else f"{self.count} seat{'' if self.count == 1 else 's'}"
        return f"{n} ({'current booking' if self.current else 'ordinary booking'})"


def read_seats(text: str) -> Seats | None:
    """Understands IRCTC's words, like CURR_AVBL-0012. Waiting list, RAC and "not available" are None."""
    t = " ".join(str(text or "").upper().split())
    if re.search(r"\bNOT[ _-]*(AVAILABLE|AVBL|AVL)", t):
        return None
    m = re.search(r"(CURR\w*?[ _-]*)?(?:AVAILABLE|AVBL|AVL)\D{0,3}(\d+)?", t)
    if not m or (m[2] and int(m[2]) == 0):
        return None
    return Seats(bool(m[1]), int(m[2]) if m[2] else None)


# ---------- asking RailKit ----------
def ready() -> bool:
    return (ROOT / "node_modules" / "railkit" / "package.json").exists()


def ask_railkit(trip: Trip, key: str, root: Path = ROOT) -> dict[str, str]:
    """One check. Returns every class RailKit lists for the train, like {"3A": "CURR_AVBL-0012"}."""
    node = shutil.which("node")
    if not node:
        raise Problem("Node.js is missing on this PC. Install it from nodejs.org.", final=True)
    # RailKit's code is scrambled, so nobody can read what it does. Node keeps it away from your files and other programs.
    command = [node, "--permission", "--no-warnings", f"--allow-fs-read={root / 'check.mjs'}", f"--allow-fs-read={root / 'package.json'}",
               f"--allow-fs-read={root / 'node_modules'}{os.sep}*", str(root / "check.mjs"),
               trip.train, trip.start, trip.end, f"{trip.departure:%d-%m-%Y}"]
    env = {"RAILKIT_API_KEY": key, "SystemRoot": os.environ.get("SystemRoot", r"C:\Windows")}
    try:
        out = subprocess.run(command, env=env, cwd=root, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
                             stdin=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW).stdout
    except subprocess.TimeoutExpired:
        raise Problem("RailKit took more than a minute to answer.") from None
    line = next((l[7:] for l in out.splitlines() if l.startswith("RESULT ")), None)
    if line is None:
        raise Problem("RailKit's package did not answer. Install it again, as the README says.")
    return understand(json.loads(line))


def understand(answer: dict) -> dict[str, str]:
    if not answer.get("success"):
        why, code = str(answer.get("error") or "no reason given")[:200], answer.get("statusCode")
        if code in (401, 403) or re.search(r"api key", why, re.I):
            raise Problem(f"RailKit did not accept your key: {why}", final=True)
        if code == 429 or re.search(r"usage limit", why, re.I):
            raise Problem(f"RailKit says your plan's limit is reached: {why}", final=True)
        raise Problem(f"RailKit could not check: {why}")
    try:
        return {s["travelClass"]: str(s.get("rawStatus") or s.get("availabilityText") or "") for s in answer["data"]["availability"]}
    except (KeyError, TypeError):
        raise Problem("RailKit's answer has changed, so I can't read it.") from None


class Usage:
    """Counts this month's checks, because a RailKit plan has a monthly limit."""

    def __init__(self, path: Path = DATA / "usage.json"):
        self.path = path

    def used(self) -> int:
        try:
            return int(json.loads(self.path.read_text(encoding="utf-8")).get(f"{date.today():%Y-%m}", 0))
        except (OSError, ValueError, AttributeError):
            return 0

    def add(self) -> None:
        n = self.used() + 1
        self.path.parent.mkdir(exist_ok=True)
        self.path.write_text(json.dumps({f"{date.today():%Y-%m}": n}), encoding="utf-8")


# ---------- the watch ----------
class Watcher:
    """Checks again and again until the train leaves. `ui` receives status(text), log(text), alert(title, text, seats) and ended()."""
    FAILS = 3                     # tell you after this many failed checks in a row, so silence never looks like "no seats"

    def __init__(self, trip: Trip, ask, usage: Usage, allowed: int, ui):
        self.trip, self.ask, self.usage, self.allowed, self.ui = trip, ask, usage, allowed, ui
        self.stop = threading.Event()
        self.open, self.fails = {}, 0

    def begin(self) -> None:
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        # Keeps the PC awake while watching. The screen may still go off.
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
        try:
            self._watch()
        except Exception as e:                    # never stop without saying so
            self.ui.alert("Seat Alert stopped", f"Something went wrong ({type(e).__name__}: {e}). Start it again.", False)
        finally:
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000000)
            self.ui.ended()

    def _watch(self) -> None:
        due = self.trip.begins()
        if due > datetime.now() + timedelta(minutes=1):
            self.ui.log(f"Checks start {due:%a %d %b at %I:%M %p}, when the chart is due.")
        while self._wait_until(due):
            if datetime.now() >= self.trip.departure:
                self.ui.log("The train's departure time has passed, so I stopped.")
                return
            if self.usage.used() >= self.allowed:
                self.ui.alert("Seat Alert stopped", f"This month's {self.allowed} checks are used up, so I can't check train {self.trip.train} any more.", False)
                return
            if not self.once():
                return
            due = min(datetime.now() + timedelta(minutes=self.trip.every), self.trip.departure)

    def _wait_until(self, due: datetime) -> bool:
        """False if you pressed Stop. Looks at the clock often, because a PC that slept wakes up late."""
        while (left := (due - datetime.now()).total_seconds()) > 0:
            self.ui.status(f"Next check at {due:%I:%M %p}" + (f" on {due:%a %d %b}" if due.date() != date.today() else ""))
            if self.stop.wait(min(left, 20)):
                return False
        return not self.stop.is_set()

    def once(self) -> bool:
        """One check. Returns False if there is no point in going on."""
        self.ui.status("Checking")
        self.usage.add()
        try:
            answer = self.ask(self.trip)
        except Problem as e:
            self.fails += 1
            self.ui.log(str(e))
            if e.final:
                self.ui.alert("Seat Alert stopped", str(e), False)
                return False
            if self.fails == self.FAILS:
                self.ui.alert("Seat Alert can't check right now", f"{self.FAILS} checks in a row failed, so you could be missing seats. I'll keep trying. "
                              f"Last problem: {e}", False)
            return True
        if self.stop.is_set():
            return False
        if self.fails >= self.FAILS:
            self.ui.alert("Seat Alert is checking again", self.trip.title(), False)
        self.fails = 0
        found = {}
        for cls in self.trip.classes:
            seats = read_seats(answer.get(cls))
            if seats and (seats.count is None or seats.count >= self.trip.people):
                found[cls] = seats
        self.ui.log(", ".join(f"{c}: {read_seats(answer.get(c)) or answer.get(c) or 'nothing to book'}" for c in self.trip.classes))
        # Tell you when a class opens, not again at every check while it stays open.
        news = {c: s for c, s in found.items() if c not in self.open or self.open[c].current != s.current}
        self.open = found
        if news:
            self.ui.alert(f"Seats on {self.trip.train}: {', '.join(news)}",
                          "\n".join(f"{c}: {s}" for c, s in news.items()) + f"\n{self.trip.title()}\nBook on IRCTC soon, they can go in minutes.", True)
        return True


# ---------- what is remembered ----------
def save(settings: dict, path: Path = DATA / "settings.json") -> None:
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(settings, indent=1), encoding="utf-8")


def load(path: Path = DATA / "settings.json") -> dict:
    try:
        found = json.loads(path.read_text(encoding="utf-8"))
        return found if isinstance(found, dict) else {}
    except (OSError, ValueError):
        return {}


def as_dict(trip: Trip) -> dict:
    return asdict(trip)
