import assert from "node:assert/strict";
import { test } from "node:test";
import { chartDue, checksNeeded, compare, departure, nextCheck, readSeats, readTrain, readTrip, results, tidy, title, understand } from "../public/trip.js";

const NOW = Date.parse("2027-01-04T12:00:00+05:30");
const form = (more) => ({ train: "12191", start: "nzm", end: "GWL ", day: "2027-01-05", leaves: "14:05", classes: ["3A", "SL"], people: "1", every: "15", now: false, ...more });
const at = (ist) => Date.parse(`${ist}:00+05:30`);

test("reads IRCTC's words", () => {
  for (const [words, want] of [
    ["CURR_AVBL-0012", [true, 12]], ["CURR_AVBL 1", [true, 1]], ["CURR_AVBL", [true, null]], ["Current Available 7", [true, 7]], ["AVAILABLE-0012", [false, 12]], ["AVL 12", [false, 12]],
    ...["CURR_AVBL-0000", "AVAILABLE-0000", "NOT AVAILABLE", "NOT_AVAILABLE", "NOT AVL", "GNWL31/WL23", "RAC 9", "REGRET", "TRAIN DEPARTED", "CHARTING DONE", "", null, undefined].map((w) => [w, null]),
  ]) assert.deepEqual(readSeats(words), want && { current: want[0], count: want[1] }, String(words));
});

test("knows when the chart is due, in Indian time", () => {
  for (const [leaves, due] of [["05:00", "2027-01-04T19:00"], ["05:01", "2027-01-04T20:00"], ["14:00", "2027-01-04T20:00"], ["14:01", "2027-01-05T04:01"], ["23:30", "2027-01-05T13:30"], ["00:10", "2027-01-04T14:10"]])
    assert.equal(chartDue(form({ leaves })), at(due), leaves);
});

test("cleans up the form and refuses a wrong one", () => {
  const trip = readTrip(form(), NOW);
  assert.deepEqual(trip, { train: "12191", start: "NZM", end: "GWL", day: "2027-01-05", leaves: "14:05", classes: ["SL", "3A"], people: 1, every: 15, now: false, trainName: "", startName: "", endName: "" });
  for (const [more, why] of [[{ train: "1219" }, /5 digits/], [{ start: "New Delhi" }, /From/], [{ end: "" }, /To/], [{ end: "NZM" }, /same station/], [{ day: "" }, /date/], [{ day: "2027-13-40" }, /date/],
    [{ leaves: "25:99" }, /date/], [{ classes: [] }, /class/], [{ classes: "SL" }, /class/], [{ people: "7" }, /seats/], [{ every: "0" }, /how often/], [{ day: "2027-01-04", leaves: "11:59" }, /already left/],
    [{ day: "2027-02-20", now: true, every: "2" }, /too many/]])
    assert.throws(() => readTrip(form(more), NOW), why, JSON.stringify(more));
  assert.throws(() => readTrip(null, NOW));
});

test("plans the checks", () => {
  const trip = readTrip(form(), NOW);
  assert.equal(checksNeeded(trip, NOW), 40);                                        // 10 hours, every 15 minutes
  assert.equal(nextCheck(trip, NOW), at("2027-01-05T04:05"));                       // not before the chart
  assert.equal(nextCheck({ ...trip, now: true }, NOW), NOW + 15 * 60_000);
  assert.equal(nextCheck(trip, departure(trip) - 60_000), departure(trip));         // never after the train
});

test("tells you once when a class opens, and again if it reopens", () => {
  const trip = readTrip(form({ people: 2 }), NOW);
  let r = compare(trip, {}, { SL: "CURR_AVBL-0001", "3A": "CURR_AVBL-0004" });
  assert.deepEqual([r.open, r.news], [{ "3A": "current" }, ["3A: 4 seats (current booking)"]]);
  assert.deepEqual(compare(trip, r.open, { "3A": "CURR_AVBL-0003" }).news, []);
  r = compare(trip, r.open, { "3A": "WL 4" });
  assert.deepEqual([r.open, r.news, r.line], [{}, [], "SL=;3A=WL 4"]);
  assert.equal(compare(trip, r.open, { "3A": "CURR_AVBL-0003" }).news.length, 1);
  assert.equal(compare(trip, { SL: "ordinary" }, { SL: "CURR_AVBL-0009" }).news.length, 1);
});

test("understands RailKit's answers", () => {
  const list = [{ travelClass: "3A", rawStatus: "CURR_AVBL-0004", availabilityText: "AVL 4" }, { travelClass: "SL", rawStatus: "", availabilityText: "WL 4" }];
  assert.deepEqual(understand({ success: true, data: { availability: list } }), { seats: { "3A": "CURR_AVBL-0004", SL: "WL 4" } });
  for (const [answer, final] of [[{ success: false, error: "Invalid API key", statusCode: 401 }, true], [{ success: false, error: "Usage limit exceeded" }, true], [{ success: false, error: "Oops", statusCode: 500 }, false], [{ success: true, data: {} }, false], [undefined, false]])
    assert.equal(understand(answer).final, final, JSON.stringify(answer));
});

test("says results in plain words", () => {
  const trip = readTrip(form({ classes: ["SL", "3E", "3A", "2A", "1A", "2S", "CC", "EC"] }), NOW);
  const { line } = compare(trip, {}, { SL: "GNWL31/WL23", "3E": "RAC 9", "3A": "CURR_AVBL-0012", "2A": "AVAILABLE-0001", "1A": "NOT AVAILABLE", CC: "TRAIN DEPARTED", EC: "x=y;z" + "é".repeat(300) + "A".repeat(300) });
  assert.ok(line.length <= 250, line);      // the most a run's notes can hold
  assert.deepEqual(results(line).map((r) => `${r.name} ${r.words}${r.open ? " *" : ""}`), ["SL Waiting list", "3E RAC only", "3A 12 seats (current booking) *", "2A 1 seat (ordinary booking) *", "1A No seats", "2S Nothing to book", "CC Train Departed", "EC xyzAaaaaaaaaaaaaaaaa"]);
});

test("reads a train's stops", () => {
  const stop = (stnCode, stnName, departure) => ({ stnCode, stnName, arrival: "--", departure, day: "1" });
  const good = { success: true, data: { trainInfo: { train_name: "SHRIDHAM SF EXP" }, route: [stop("NZM", "H NIZAMUDDIN JN", "14:05"), stop("MTJ", "MATHURA JN ", "15:43"), stop("JBP", "JABALPUR", "--")] } };
  assert.deepEqual(readTrain(good), { name: "Shridham SF Exp", stops: [{ code: "NZM", name: "H Nizamuddin JN", leaves: "14:05" }, { code: "MTJ", name: "Mathura JN", leaves: "15:43" }, { code: "JBP", name: "Jabalpur", leaves: "" }] });
  for (const bad of [{ success: false, error: "Train not found" }, { success: true, data: {} }, { success: true, data: { route: [stop("NZM", "X", "")] } }, undefined]) assert.ok(readTrain(bad).problem);
  const trip = readTrip(form({ trainName: "SHRIDHAM SF EXP", startName: "H NIZAMUDDIN JN", endName: "GWALIOR<b>" }), NOW);
  assert.match(title(trip), /^Shridham SF Exp, H Nizamuddin JN to Gwalior<b>, leaves Tue, 5 Jan, 2:05/);
  assert.equal(tidy(tidy("NEW DELHI")), "New Delhi");
});
