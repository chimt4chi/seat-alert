"""Puts Seat Alert on your own Vercel account, so that it keeps watching while this PC is off. Run it again to update it."""
import json
import re
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import watch
from app import unlock

VERCEL, PROJECT = "vercel@69.10.0", "seat-alert"


class Stop(Exception):
    """Something the person has to know. The message is shown to them."""


def vercel(*args: str, send: str | None = None, read=False) -> tuple[bool, str]:
    """Runs one Vercel command. Secrets go in `send`, never in `args`, because other programs can see a command's words."""
    npx = shutil.which("npx")
    if not npx:
        raise Stop("Node.js is missing on this PC. Install it from nodejs.org, then try again.")
    done = subprocess.run([npx, "--yes", VERCEL, *args], cwd=HERE, input=send, stdout=subprocess.PIPE if read else None, text=True, encoding="utf-8", errors="replace")
    return done.returncode == 0, (done.stdout or "").strip()


def must(problem: str, *args: str, **more) -> str:
    ok, out = vercel(*args, **more)
    if not ok:
        raise Stop(f"{problem} The lines above say why.")
    return out


def sign_in() -> None:
    while True:
        ok, out = vercel("whoami", read=True)
        if ok and out:
            name = out.splitlines()[-1].strip()
            if input(f'\nYou are signed in to Vercel as "{name}". Put Seat Alert on this account? (y/n) ').strip().lower().startswith("y"):
                return
            must("Vercel could not sign you out.", "logout")
        print("\nSign in to your own Vercel account, or make a free one, in the browser window that opens.")
        must("The sign-in did not finish.", "login")


def choose_passcode(has_one: bool) -> str:
    print("\nChoose a passcode for the app, at least 10 characters. You type it once on your phone. Don't reuse another password.")
    while True:
        code = input("Passcode" + (" (press Enter to keep the one you have)" if has_one else "") + ": ").strip()
        if (has_one and not code) or len(code) >= 10:
            return code
        print("That is too short.")


def address(deployment: str) -> str:
    """The page's lasting address. Every version also gets its own longer one, which is not open to phones."""
    ok, out = vercel("inspect", deployment, "--json", read=True)
    names = re.findall(r"[a-z0-9-]+\.vercel\.app", json.dumps(json.loads(out).get("aliases") or [])) if ok else []
    if not names:
        raise Stop("It is online, but I could not find its address. Open vercel.com, choose seat-alert and press Visit.")
    return "https://" + min(names, key=len)


def main() -> None:
    saved = watch.load()
    secrets = {"RAILKIT_API_KEY": unlock(saved.get("key", ""))}
    if not secrets["RAILKIT_API_KEY"]:
        raise Stop("Save your RailKit key in Seat Alert on this PC first.")
    print("This puts Seat Alert on Vercel, a company that runs small apps for free.\n"
          "Vercel gets the app, your RailKit key and the passcode you choose. Only your Vercel account can manage them.")
    sign_in()

    print("\nGetting its place on Vercel ready")
    link = ("link", "--yes", "--project", PROJECT)
    if not vercel(*link, read=True)[0]:
        must("Vercel could not make the project.", "project", "create", PROJECT)
        must("Vercel could not find the project it just made.", *link)
    names = must("Vercel could not list the settings.", "env", "ls", "--environment", "production", read=True)
    if code := choose_passcode("PASSCODE" in names):
        secrets["PASSCODE"] = code
    for name, value in secrets.items():
        must(f"Vercel did not save {name}.", "env", "add", name, "--environment", "production", "--sensitive", "--force", "--yes", send=value, read=True)

    print("\nPutting it online. This takes a minute or two.")
    out = must("Vercel could not put it online.", "deploy", "--prod", "--yes", read=True)
    found = re.findall(r"https://[\w.-]+\.vercel\.app", out)
    if not found:
        raise Stop("Vercel did not say where it put the app. Open vercel.com and choose seat-alert.")
    page = address(found[-1])
    (HERE.parent / "data" / "online.txt").write_text(page + "\n", encoding="utf-8")
    print(f"\nSeat Alert is online:\n\n    {page}\n\nOpen that in Chrome on your phone, type your passcode, then press Install app and Turn on alerts.")
    webbrowser.open(page)


if __name__ == "__main__":
    try:
        main()
    except Stop as e:
        print(f"\n{e}")
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.")
    input("\nPress Enter to close this window. ")
