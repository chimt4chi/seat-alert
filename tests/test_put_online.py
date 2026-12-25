"""python -m unittest discover tests   (a stand-in plays the Vercel command, so nothing goes online)"""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parent / "online")]
import put_online
from app import lock

SAVED = {"key": lock("rk-secret")}


class Online(unittest.TestCase):
    def go(self, typed, saved=SAVED, signed_in=("me",), project=True, settings="", broken=()):
        """Returns (every Vercel command, what was sent to it, what the window said)."""
        calls, sent, who, made = [], {}, list(signed_in), [project]

        def vercel(*args, send=None, read=False):
            calls.append(" ".join(args))
            if send is not None:
                sent[args[2]] = send
            if args[0] in broken:
                return False, ""
            if args[0] == "whoami":
                return bool(who), who[0] if who else ""
            if args[0] == "logout":
                who.clear()
            if args[0] == "login":
                who[:] = ["me"]
            if args[:2] == ("project", "create"):
                made[0] = True
            if args[0] == "link":
                return made[0], ""
            if args[:2] == ("env", "ls"):
                return True, settings
            if args[0] == "deploy":
                return True, "https://seat-alert-9x8y7z-me.vercel.app"
            if args[0] == "inspect":
                return True, json.dumps({"aliases": ["seat-alert-me-projects.vercel.app", "seat-alert-kappa.vercel.app"]})
            return True, ""

        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(put_online, "vercel", vercel), mock.patch.object(put_online, "HERE", Path(tmp, "online")), \
                mock.patch("builtins.input", side_effect=typed), mock.patch.object(put_online.webbrowser, "open") as browser, \
                mock.patch.object(put_online.watch, "load", lambda: saved), redirect_stdout(io.StringIO()) as said:
            Path(tmp, "data").mkdir()
            try:
                put_online.main()
            except put_online.Stop as e:
                print(e)
            self.opened = [c.args[0] for c in browser.call_args_list]
        return calls, sent, said.getvalue()

    def test_first_time(self):
        calls, sent, said = self.go(["y", "short", "a long passcode"], signed_in=(), project=False)
        self.assertEqual(sent, {"RAILKIT_API_KEY": "rk-secret", "PASSCODE": "a long passcode"})
        self.assertEqual([c.split()[0] for c in calls], ["whoami", "login", "whoami", "link", "project", "link", "env", "env", "env", "deploy", "inspect"])
        self.assertEqual(self.opened, ["https://seat-alert-kappa.vercel.app"])
        for secret in sent.values():
            self.assertNotIn(secret, " ".join(calls) + said)

    def test_update_keeps_the_passcode(self):
        calls, sent, _ = self.go(["y", ""], settings="PASSCODE  Encrypted  Production")
        self.assertEqual(set(sent), {"RAILKIT_API_KEY"})
        self.assertNotIn(f"project create {put_online.PROJECT}", calls)

    def test_someone_elses_account(self):
        calls, _, said = self.go(["n", "y", "a long passcode"], signed_in=("other",))
        self.assertLess(calls.index("logout"), calls.index("login"))
        self.assertEqual(len(self.opened), 1)

    def test_stops_and_says_why(self):
        for more, why in (({"saved": {}}, "Save your RailKit key"), ({"broken": ("deploy",)}, "could not put it online"),
                          ({"broken": ("env",)}, "could not list"), ({"broken": ("inspect",)}, "could not find its address")):
            calls, sent, said = self.go(["y", "a long passcode"], **more)
            self.assertIn(why, said)
            self.assertEqual(self.opened, [])
            if "saved" in more:
                self.assertEqual((calls, sent), ([], {}))


if __name__ == "__main__":
    unittest.main()
