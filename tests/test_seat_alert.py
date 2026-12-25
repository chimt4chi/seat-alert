"""python -m unittest discover tests   (nothing here contacts RailKit, ntfy or IRCTC)"""
import json
import shutil
import sys
import tempfile
import threading
import unittest
import xml.dom.minidom
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import notify
import watch
from watch import Problem, Seats, Trip, Usage, Watcher, read_seats


def trip(hours=3, **changes) -> Trip:
    leaves = datetime.now() + timedelta(hours=hours)
    base = dict(start="NZM", end="GWL", day=leaves.date().isoformat(), leaves=f"{leaves:%H:%M}", train="12191", classes=["SL", "3A"], now=True)
    return Trip(**{**base, **changes})


class Screen:
    def __init__(self): self.logs, self.alerts, self.over = [], [], threading.Event()
    def status(self, s): pass
    def log(self, s): self.logs.append(s)
    def alert(self, *a): self.alerts.append(a)
    def ended(self): self.over.set()


class Folder(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)


class Reading(unittest.TestCase):
    def test_words(self):
        for text, want in {
            "CURR_AVBL-0012": Seats(True, 12), "CURR_AVBL 1": Seats(True, 1), "CURR_AVBL": Seats(True, None), "Current Available 7": Seats(True, 7),
            "AVAILABLE-0012": Seats(False, 12), "AVL 12": Seats(False, 12), "CURR_AVBL-0000": None, "AVAILABLE-0000": None,
            "NOT AVAILABLE": None, "NOT_AVAILABLE": None, "NOT AVL": None, "GNWL31/WL23": None, "RAC 9": None, "REGRET": None,
            "TRAIN DEPARTED": None, "CHARTING DONE": None, "": None, None: None}.items():
            self.assertEqual(read_seats(text), want, text)

    def test_answers(self):
        good = {"success": True, "data": {"availability": [{"travelClass": "3A", "rawStatus": "CURR_AVBL-0004", "availabilityText": "AVL 4"},
                                                           {"travelClass": "SL", "rawStatus": "", "availabilityText": "WL 4"}]}}
        self.assertEqual(watch.understand(good), {"3A": "CURR_AVBL-0004", "SL": "WL 4"})
        self.assertEqual(watch.understand({"success": True, "data": {"availability": []}}), {})
        for bad, final in (({"success": False, "error": "Invalid API key", "statusCode": 401}, True), ({"success": False, "error": "Usage limit exceeded"}, True),
                           ({"success": False, "error": "Internal server error", "statusCode": 500}, False), ({"success": True, "data": {}}, False), ({}, False)):
            with self.assertRaises(Problem) as e:
                watch.understand(bad)
            self.assertEqual(e.exception.final, final, bad)


class Trips(unittest.TestCase):
    def test_chart_times(self):
        for leaves, want in {"14:05": "2099-01-05 04:05", "14:00": "2099-01-04 20:00", "05:01": "2099-01-04 20:00", "05:00": "2099-01-04 19:00",
                             "00:30": "2099-01-04 14:30", "23:59": "2099-01-05 13:59"}.items():
            self.assertEqual(trip(day="2099-01-05", leaves=leaves).chart_due(), datetime.fromisoformat(want), leaves)

    def test_bad_trips_are_explained(self):
        trip().check()
        for change in ({"start": "DELHI JN"}, {"end": "NZM"}, {"train": "1219"}, {"classes": []}, {"classes": ["XX"]}, {"people": 0}, {"day": "2020-01-01"}):
            with self.assertRaises(Problem, msg=str(change)):
                trip(**change).check()

    def test_free_plan_covers_ten_hours_at_15_minutes(self):
        self.assertIn(trip(10, every=15).checks_needed(), (40, 41))
        self.assertGreater(trip(10, every=10).checks_needed(), 50)


class Watching(Folder):
    def watcher(self, answers, allowed=50, **changes):
        answers = iter(answers)

        def ask(_):
            a = next(answers)
            if isinstance(a, Exception):
                raise a
            return a
        self.ui = Screen()
        return Watcher(trip(**changes), ask, Usage(self.tmp / "usage.json"), allowed, self.ui)

    def seats(self): return [a[0] for a in self.ui.alerts if a[2]]

    def test_tells_you_once_each_time_seats_open(self):
        w = self.watcher([{"SL": "NOT AVAILABLE"}, {"3A": "CURR_AVBL-0004"}, {"3A": "CURR_AVBL-0002"}, {"3A": "CURR_AVBL-0002", "SL": "CURR_AVBL-0001"}, {},
                          {"3A": "CURR_AVBL-0009"}])
        counts = []
        for _ in range(6):
            self.assertTrue(w.once())
            counts.append(len(self.seats()))
        self.assertEqual(counts, [0, 1, 1, 2, 2, 3])
        self.assertEqual(self.seats()[:2], ["Seats on 12191: 3A", "Seats on 12191: SL"])
        self.assertIn("4 seats (current booking)", self.ui.alerts[0][1])

    def test_only_your_classes_and_enough_seats(self):
        w = self.watcher([{"2A": "CURR_AVBL-0040"}, {"3A": "CURR_AVBL-0002"}, {"3A": "CURR_AVBL-0003"}], people=3)
        for _ in range(3):
            w.once()
        self.assertEqual(len(self.seats()), 1)

    def test_ordinary_seats_then_current_booking_are_two_alerts(self):
        w = self.watcher([{"3A": "AVAILABLE-0005"}, {"3A": "CURR_AVBL-0005"}])
        w.once(), w.once()
        self.assertIn("ordinary booking", self.ui.alerts[0][1])
        self.assertIn("current booking", self.ui.alerts[1][1])

    def test_trouble_is_reported_once_and_recovery_too(self):
        w = self.watcher([Problem("busy")] * 5 + [{}])
        for _ in range(6):
            self.assertTrue(w.once())
        self.assertEqual([a[0] for a in self.ui.alerts], ["Seat Alert can't check right now", "Seat Alert is checking again"])

    def test_a_refused_key_ends_it(self):
        w = self.watcher([Problem("bad key", final=True)])
        w._run()
        self.assertTrue(self.ui.over.is_set())
        self.assertEqual(w.usage.used(), 1)
        self.assertEqual(self.ui.alerts[0][0], "Seat Alert stopped")

    def test_never_goes_over_the_monthly_limit(self):
        w = self.watcher([{}] * 9, allowed=3)
        with mock.patch.object(Watcher, "_wait_until", lambda self, due: not self.stop.is_set()):
            w._run()
        self.assertEqual(w.usage.used(), 3)
        self.assertIn("used up", self.ui.alerts[-1][1])

    def test_ends_when_the_train_has_left_and_on_stop(self):
        w = self.watcher([])
        w.trip = trip(-1)
        w._run()
        self.assertIn("departure time has passed", self.ui.logs[-1])
        w = self.watcher([{}])
        w.begin()
        while not w.usage.used():
            pass
        w.stop.set()
        self.assertTrue(self.ui.over.wait(5))

    def test_a_crash_is_never_silent(self):
        w = self.watcher([ValueError("odd")])
        w._run()
        self.assertEqual(self.ui.alerts[0][0], "Seat Alert stopped")

    def test_usage_starts_again_each_month(self):
        u = Usage(self.tmp / "u.json")
        u.path.write_text('{"2020-01": 50}')
        self.assertEqual(u.used(), 0)
        u.add()
        self.assertEqual(u.used(), 1)


STAND_IN = """
import fs from "fs"; import cp from "child_process";
let key; export function configure(k) { key = k; }
export async function getAvailabilityV2(train, from, to, day, quota) {
  console.log("noise the package might print");
  if (train === "00001") throw new Error("Request timed out");
  if (train === "00002") return { success: false, error: "Invalid API key", statusCode: 401 };
  const tries = { read: () => fs.readFileSync(new URL("../../data/secret.txt", import.meta.url)), write: () => fs.writeFileSync("x.txt", "x"), run: () => cp.execSync("whoami") };
  const got = Object.entries(tries).filter(([, f]) => { try { f(); return true; } catch { return false; } }).map(([k]) => k);
  return { success: true, data: { availability: [
    { travelClass: "3A", rawStatus: "CURR_AVBL-0012", availabilityText: "AVL 12" },
    { travelClass: "SL", rawStatus: [key, from, to, day, quota, "got:" + got].join(" ") }] } };
}
"""


class Package(Folder):
    """The real check.mjs and the real lock around it, with a stand-in for RailKit's package."""

    def setUp(self):
        super().setUp()
        self.root = self.tmp / "a folder"
        pkg = self.root / "node_modules" / "railkit"
        pkg.mkdir(parents=True)
        (self.root / "data").mkdir()
        (self.root / "data" / "secret.txt").write_text("secret")
        for f in ("check.mjs", "package.json"):
            shutil.copy(HERE.parent / f, self.root / f)
        (pkg / "package.json").write_text('{"name":"railkit","type":"module","exports":"./i.js"}')
        (pkg / "i.js").write_text(STAND_IN, encoding="utf-8")

    def test_a_check_and_the_lock(self):
        t = trip()
        answer = watch.ask_railkit(t, "test-key", self.root)
        self.assertEqual(answer["3A"], "CURR_AVBL-0012")
        self.assertEqual(answer["SL"], f"test-key NZM GWL {t.departure:%d-%m-%Y} GN got:")       # got nothing: no files, no programs

    def test_problems(self):
        with self.assertRaises(Problem) as e:
            watch.ask_railkit(trip(train="00001"), "k", self.root)
        self.assertFalse(e.exception.final)
        with self.assertRaises(Problem) as e:
            watch.ask_railkit(trip(train="00002"), "k", self.root)
        self.assertTrue(e.exception.final)
        shutil.rmtree(self.root / "node_modules")
        with self.assertRaises(Problem):
            watch.ask_railkit(trip(), "k", self.root)


class Telling(unittest.TestCase):
    def test_toast_is_safe_whatever_the_text(self):
        for seats in (True, False):
            doc = xml.dom.minidom.parseString(notify.toast_xml('A & B <x> "', "1\n2 $(whoami) ]]>", seats))
            self.assertEqual(doc.getElementsByTagName("text")[0].firstChild.data, 'A & B <x> "')
            self.assertEqual(len(doc.getElementsByTagName("action")), 2 if seats else 1)

    def test_phone(self):
        got = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                got.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                self.send_response(200)
                self.end_headers()
            def log_message(self, *a): pass
        server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}"
        self.assertEqual(notify.on_phone("my-topic", "Seats", "3A: 4", True, url), "")
        self.assertEqual(got[0], {"topic": "my-topic", "title": "Seats", "message": "3A: 4", "priority": 5, "click": notify.IRCTC})
        server.shutdown()
        server.server_close()
        self.assertIn("could not be sent", notify.on_phone("my-topic", "Seats", "x", True, url))

    def test_topics_are_not_guessable(self):
        self.assertRegex(notify.new_topic(), r"^seat-alert-[0-9a-f]{20}$")
        self.assertNotEqual(notify.new_topic(), notify.new_topic())


if __name__ == "__main__":
    unittest.main()
