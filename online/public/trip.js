// The rules, used by the page and the server: when to check, and what counts as a seat. All times are Indian time.
export const NAMES = { SL: "Sleeper", "3E": "AC 3 economy", "3A": "AC 3 tier", "2A": "AC 2 tier", "1A": "AC first", "2S": "Second sitting", CC: "Chair car", EC: "Executive chair" };
export const CLASSES = Object.keys(NAMES);
export const EVERY = [2, 5, 10, 15, 30];      // minutes between checks
export const MOST_CHECKS = 1000;              // for one watch
const MINUTE = 60_000, HOUR = 60 * MINUTE;

export const departure = (trip) => Date.parse(`${trip.day}T${trip.leaves}:00+05:30`);

/** Current booking opens when the first chart is made: 8 PM the evening before for trains that leave from
 *  05:01 to 14:00, and 10 hours before for the rest (Railway Board, December 2025). */
export function chartDue(trip) {
  if (trip.leaves > "05:00" && trip.leaves <= "14:00") return Date.parse(`${trip.day}T20:00:00+05:30`) - 24 * HOUR;
  return departure(trip) - 10 * HOUR;
}

export const begins = (trip, now) => (trip.now ? now : Math.max(now, chartDue(trip)));
export const checksNeeded = (trip, now) => Math.max(0, Math.ceil((departure(trip) - begins(trip, now)) / (trip.every * MINUTE)));
export const nextCheck = (trip, now) => Math.min(Math.max(now + trip.every * MINUTE, begins(trip, now)), departure(trip));

export const clock = (ms) => new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const place = (trip, end) => trip[`${end}Name`] || trip[end];
export const title = (trip) => `${trip.trainName || trip.train}, ${place(trip, "start")} to ${place(trip, "end")}, leaves ${clock(departure(trip))}`;

/** RailKit writes names in capitals: "NEW DELHI" becomes "New Delhi". Short ones like "JN" and "SF" stay as they are. */
export const tidy = (name) => String(name ?? "").replace(/[^ -~]/g, "").trim().slice(0, 40).replace(/[A-Z]{3,}/g, (w) => w[0] + w.slice(1).toLowerCase());

/** Returns a clean trip, or throws an Error whose message is for the person filling in the form. */
export function readTrip(form, now) {
  const text = (v) => String(v ?? "").trim().toUpperCase();
  const trip = {
    train: text(form?.train), start: text(form?.start), end: text(form?.end), day: text(form?.day), leaves: text(form?.leaves),
    classes: CLASSES.filter((c) => Array.isArray(form?.classes) && form.classes.includes(c)),
    people: Number(form?.people), every: Number(form?.every), now: form?.now === true,
    trainName: tidy(form?.trainName), startName: tidy(form?.startName), endName: tidy(form?.endName),
  };
  if (!/^\d{5}$/.test(trip.train)) throw new Error("The train number has 5 digits, like 12191.");
  for (const [name, code] of [["From", trip.start], ["To", trip.end]])
    if (!/^[A-Z]{1,5}$/.test(code)) throw new Error(`${name}: use the station's code, like NZM or GWL.`);
  if (trip.start === trip.end) throw new Error("From and To are the same station.");
  if (!/^\d{4}-\d\d-\d\d$/.test(trip.day) || !/^\d\d:\d\d$/.test(trip.leaves) || Number.isNaN(departure(trip))) throw new Error("Fill in the date and the time the train leaves.");
  if (!trip.classes.length) throw new Error("Tick at least one class.");
  if (!(Number.isInteger(trip.people) && trip.people >= 1 && trip.people <= 6)) throw new Error("Choose 1 to 6 seats.");
  if (!EVERY.includes(trip.every)) throw new Error("Choose how often to check.");
  if (departure(trip) <= now) throw new Error("That train has already left. Check the date and time.");
  if (checksNeeded(trip, now) > MOST_CHECKS) throw new Error("That is too many checks. Check less often, or untick \"Start checking now\".");
  return trip;
}

/** Understands IRCTC's words, like CURR_AVBL-0012. Waiting list, RAC and "not available" are null. */
export function readSeats(words) {
  const t = String(words ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  if (/\bNOT[ _-]*(AVAILABLE|AVBL|AVL)/.test(t)) return null;
  const m = t.match(/(CURR\w*?[ _-]*)?(?:AVAILABLE|AVBL|AVL)\D{0,3}(\d+)?/);
  if (!m || (m[2] && Number(m[2]) === 0)) return null;
  return { current: Boolean(m[1]), count: m[2] ? Number(m[2]) : null };
}

const say = ({ current, count }) => `${count ?? ""} ${count === 1 ? "seat" : "seats"} (${current ? "current" : "ordinary"} booking)`.trim();

/** Compares one answer with what was open before. `news` is what to tell you: a class that has just opened. */
export function compare(trip, before, answer) {
  const open = {}, news = [];
  for (const c of trip.classes) {
    const seats = readSeats(answer[c]);
    if (!seats || (seats.count !== null && seats.count < trip.people)) continue;
    open[c] = seats.current ? "current" : "ordinary";
    if (before[c] !== open[c]) news.push(`${c}: ${say(seats)}`);
  }
  const line = trip.classes.map((c) => `${c}=${String(answer[c] ?? "").replace(/[^ -~]|[=;]/g, "").slice(0, 20)}`).join(";");
  return { open, news, line };
}

/** Turns that line back into what the page shows: [{ name: "3A", words: "2 seats", open: true }]. */
export const results = (line) => line.split(";").filter(Boolean).map((part) => {
  const [name, words] = part.split("="), seats = readSeats(words);
  if (seats) return { name, open: true, words: say(seats) };
  return { name, open: false, words: !words ? "Nothing to book" : /RAC/i.test(words) ? "RAC only" : /WL/i.test(words) ? "Waiting list" : /NOT|REGRET/i.test(words) ? "No seats" : tidy(words) };
});

/** The stops of a train, from RailKit's answer: { name, stops: [{ code, name, leaves }] }, or {problem}. */
export function readTrain(answer) {
  const { problem } = answer?.success ? {} : understand(answer);
  if (problem) return { problem };
  const stops = (Array.isArray(answer.data?.route) ? answer.data.route : [])
    .map((s) => ({ code: String(s?.stnCode ?? "").trim().toUpperCase(), name: tidy(s?.stnName), leaves: String(s?.departure ?? "").match(/^\d\d:\d\d/)?.[0] ?? "" }))
    .filter((s) => /^[A-Z]{1,5}$/.test(s.code));
  if (stops.length < 2 || !stops[0].leaves) return { problem: "RailKit did not give this train's stations. You can type them in instead." };
  return { name: tidy(answer.data.trainInfo?.train_name), stops };
}

/** Turns RailKit's answer into {"3A": "CURR_AVBL-0012"}, or {problem, final}. `final` means trying again won't help. */
export function understand(answer) {
  if (!answer?.success) {
    const why = String(answer?.error ?? "no reason given").slice(0, 150), code = answer?.statusCode;
    if (code === 401 || code === 403 || /api key/i.test(why)) return { problem: `RailKit did not accept your key: ${why}`, final: true };
    if (code === 429 || /usage limit/i.test(why)) return { problem: `RailKit says your plan's limit is reached: ${why}`, final: true };
    return { problem: `RailKit could not check: ${why}`, final: false };
  }
  const list = answer.data?.availability;
  if (!Array.isArray(list)) return { problem: "RailKit's answer has changed, so I can't read it.", final: false };
  return { seats: Object.fromEntries(list.map((s) => [s.travelClass, String(s.rawStatus || s.availabilityText || "")])) };
}
