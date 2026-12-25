import { CLASSES, EVERY, NAMES, begins, chartDue, checksNeeded, clock, departure, place, readTrip, results } from "./trip.js";

const $ = (id) => document.getElementById(id);
const form = $("trip");
const saved = (name) => { try { return JSON.parse(localStorage.getItem(name)); } catch { return null; } };
const keep = (name, value) => localStorage.setItem(name, JSON.stringify(value));
const make = (tag, props, ...inside) => { const e = Object.assign(document.createElement(tag), props); e.append(...inside); return e; };
const india = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });      // 2027-01-05

for (const c of CLASSES) $("classes").append(make("label", {}, make("input", { type: "checkbox", name: "classes", value: c }), make("span", {}, make("b", { textContent: c }), make("small", { textContent: NAMES[c] }))));
for (let n = 1; n <= 6; n++) $("people").append(make("label", {}, make("input", { type: "radio", name: "people", value: n, checked: n === 1 }), make("span", { textContent: n })));
for (const m of EVERY) $("every").add(new Option(`Every ${m} minutes`, m, m === 15, m === 15));

// ---------- messages, and talking to the server ----------
let fade;
function say(text, bad = true, stay = bad) {
  clearTimeout(fade);
  $("message").textContent = text;
  $("message").className = bad ? "bad" : "";
  $("message").hidden = !text;
  if (text && !stay) fade = setTimeout(say, 6000, "");
}

async function ask(method, path, body) {
  let r;
  try {
    r = await fetch(path, { method, body: body && JSON.stringify(body), headers: { authorization: `Bearer ${encodeURIComponent(saved("passcode") ?? "")}`, "content-type": "application/json" } });
  } catch {
    throw new Error("No answer. Check your internet connection.");
  }
  const answer = await r.json().catch(() => ({}));
  if (r.ok) return answer;
  if (r.status === 401) show("enter");
  throw new Error(answer.message || `Something went wrong (${r.status}).`);
}

function show(name) {
  $("enter").hidden = name !== "enter";
  $("watching").hidden = name !== "watching";
  form.hidden = name !== "trip";
  drawAlerts();
}

/** Runs one action: the button waits, and what went wrong is shown. */
async function act(button, work) {
  if (button) button.disabled = true;
  try {
    say("");
    await work();
  } catch (e) {
    if ($("enter").hidden) await refresh().catch(() => {});      // what is on the page may be old
    say(e.message);
  } finally {
    if (button) button.disabled = false;
  }
}

// ---------- alerts on this phone ----------
let pushKey = "";
const canAlert = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
if (canAlert) navigator.serviceWorker.register("/sw.js");

function drawAlerts() {
  const inside = $("enter").hidden, state = canAlert ? Notification.permission : "none";
  $("alerts").hidden = !inside || state === "granted";
  $("foot").hidden = !inside || state !== "granted";
  $("turn-on").hidden = state !== "default";
  if (state === "denied") {
    $("alerts-title").textContent = "Alerts are blocked";
    $("alerts-text").textContent = "Hold the Seat Alert icon, choose App info, then Notifications, and allow them. In Chrome, tap the icon beside the address, then Permissions.";
  } else if (state === "none") {
    $("alerts-title").textContent = "This browser can't show alerts";
    $("alerts-text").textContent = "Open this page in Chrome on your Android phone.";
  }
}

const letters = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** This phone's address for alerts. Asks for permission the first time. */
async function phone() {
  const allowed = canAlert && await Notification.requestPermission();
  drawAlerts();
  if (allowed !== "granted") throw new Error("Turn on alerts first, or I can't tell you about seats.");
  const { pushManager } = await navigator.serviceWorker.ready;
  let address = await pushManager.getSubscription();
  if (address && letters(address.options.applicationServerKey) !== pushKey) {      // the RailKit key was changed
    await address.unsubscribe();
    address = null;
  }
  const failed = () => { throw new Error("Your phone could not turn on alerts. Check your internet and try again."); };
  address ??= await Promise.race([pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey }), new Promise((r) => setTimeout(r, 25_000)).then(failed)]).catch(failed);
  return address.toJSON();
}

// ---------- the form ----------
let train = null;           // { number, name, stops } when RailKit knows the train
let byHand = false;

const stop = (id) => train?.stops[$(id).value];
const chosen = (name) => form.querySelector(`[name=${name}]:checked`).value;

function read() {
  const from = byHand ? { code: $("from-code").value, leaves: $("time").value } : stop("from"), to = byHand ? { code: $("to-code").value } : stop("to");
  if (!from || !to) throw new Error("Choose where you get on and off.");
  const day = chosen("day");
  return readTrip({
    train: $("number").value, trainName: byHand ? "" : train.name, start: from.code, startName: from.name, end: to.code, endName: to.name, leaves: from.leaves,
    day: day === "other" ? $("date").value : india(Number(day)), classes: [...form.querySelectorAll("[name=classes]:checked")].map((b) => b.value),
    people: chosen("people"), every: $("every").value, now: chosen("when") === "now",
  }, Date.now());
}

function listStops() {
  const to = $("to").value, options = (stops, first) => [new Option("Choose a station", ""), ...stops.map((s, i) => new Option(`${s.name || s.code}${s.leaves ? `, ${s.leaves}` : ""}`, i + first))];
  if (!$("from").options.length) $("from").replaceChildren(...options(train.stops.slice(0, -1), 0));
  const after = $("from").value === "" ? 1 : Number($("from").value) + 1;
  $("to").replaceChildren(...options(train.stops.slice(after), after));
  $("to").value = Number(to) >= after ? to : "";
}

function drawForm() {
  const ready = byHand || Boolean(train);
  $("found").textContent = !byHand && train ? train.name || `Train ${train.number}` : "";
  $("by-hand").textContent = byHand ? "Find the stations for me" : "Type the stations myself";
  $("by-hand").hidden = Boolean(train) && !byHand;
  $("find").hidden = byHand;
  $("rest").hidden = !ready;
  $("listed").hidden = byHand;
  $("typed").hidden = !byHand;
  $("other").hidden = chosen("day") !== "other";
  if (train && !byHand) listStops();
  $("chart").textContent = "When current booking opens";
  $("plan").textContent = "";
  if (!ready) return;
  try {
    const now = Date.now(), trip = read(), n = checksNeeded(trip, now);
    if (chartDue(trip) > now) $("chart").textContent = `About ${clock(chartDue(trip))}`;
    else $("chart").textContent = "It should be made already";
    $("plan").textContent = `Leaves ${place(trip, "start")} ${clock(departure(trip))}. ${n === 1 ? "Uses 1 RailKit check" : `Uses up to ${n} RailKit checks`}${n > 50 ? ", and the free plan has 50 a month. Check less often to use fewer." : "."}`;
  } catch { /* not filled in yet */ }
}

function use(found) {
  train = found;
  $("from").replaceChildren();
  $("to").replaceChildren();
  drawForm();
}

$("number").addEventListener("input", () => {
  $("number").value = $("number").value.replace(/\D/g, "");
  if (byHand) return;
  const known = saved("trains")?.[$("number").value];
  if (known || train) use(known ? { ...known, number: $("number").value } : null);
});
$("number").addEventListener("keydown", (e) => { if (e.key === "Enter" && !byHand) { e.preventDefault(); $("find").click(); } });
$("find").addEventListener("click", (e) => act(e.target, async () => {
  const number = $("number").value;
  if (!/^\d{5}$/.test(number)) throw new Error("The train number has 5 digits, like 12191.");
  if (train) return;
  $("found").textContent = "Looking it up";
  try {
    const found = await ask("GET", `/api/train?number=${number}`);
    keep("trains", Object.fromEntries([...Object.entries(saved("trains") ?? {}).filter(([n]) => n !== number).slice(-19), [number, found]]));
    use({ ...found, number });
  } finally {
    drawForm();
  }
}));
$("by-hand").addEventListener("click", () => { byHand = !byHand; drawForm(); });
form.addEventListener("input", () => { if ($("message").className) say(""); drawForm(); });      // an old error must not cover what you type

form.addEventListener("submit", (e) => {
  e.preventDefault();
  act(e.submitter, async () => {
    const trip = read();
    const { run } = await ask("POST", "/api/watch", { trip, phone: await phone() });
    keep("run", run);
    keep("last", { trip, byHand });
    await refresh();
    scrollTo(0, 0);
  });
});

function fillLast() {
  const { trip, byHand: hand } = saved("last") ?? {};
  if (!trip) return;
  $("number").value = trip.train;
  byHand = hand;
  $("from-code").value = trip.start; $("to-code").value = trip.end; $("time").value = trip.leaves;
  for (const box of form.querySelectorAll("[name=classes]")) box.checked = trip.classes.includes(box.value);
  for (const box of form.querySelectorAll("[name=people]")) box.checked = Number(box.value) === trip.people;
  $("every").value = trip.every;
  const known = saved("trains")?.[trip.train];
  if (!hand && known) {
    use({ ...known, number: trip.train });
    $("from").value = known.stops.findIndex((s) => s.code === trip.start);
    drawForm();
    $("to").value = known.stops.findIndex((s) => s.code === trip.end);
  }
  drawForm();
}

// ---------- the watch ----------
function draw(w) {
  pushKey = w.pushKey;
  if (!w.trip) {
    if (w.ended) say(w.ended, false, true);
    return show("trip");
  }
  const t = w.trip, now = Date.now(), checking = !w.next || w.next <= now;
  if (checking) setTimeout(quietly, 4000);      // there is news soon
  $("state").textContent = checking ? "Checking" : begins(t, now) > now && !w.at ? "Waiting for the chart" : "Watching";
  $("train").textContent = t.trainName ? `${t.trainName} (${t.train})` : `Train ${t.train}`;
  $("route").textContent = `${place(t, "start")} to ${place(t, "end")}`;
  $("leaves").textContent = `Leaves ${clock(departure(t))}`;
  const rows = w.last ? results(w.last) : t.classes.map((name) => ({ name, words: "Not checked yet" }));
  $("results").replaceChildren(...rows.map((r) => make("li", { className: r.open ? "open" : "" }, make("b", { textContent: `${r.name} ${NAMES[r.name] ?? ""}` }), make("span", { textContent: r.words }))));
  $("times").textContent = [w.at && `Last checked ${clock(w.at)}`, !checking && (w.next >= departure(t) ? "No more checks before it leaves" : `Next check ${clock(w.next)}`)].filter(Boolean).join("\n");
  $("trouble").textContent = w.problem;
  $("book").hidden = !rows.some((r) => r.open);
  show("watching");
}

const refresh = async () => draw(await ask("GET", `/api/watch?run=${saved("run") ?? ""}`));
const quietly = () => { if (!document.hidden && $("enter").hidden) refresh().catch((e) => say(e.message)); };

$("enter").addEventListener("submit", (e) => {
  e.preventDefault();
  keep("passcode", $("passcode").value);
  act(e.submitter, refresh);
});
$("stop").addEventListener("click", (e) => { if (confirm("Stop watching this train?")) act(e.target, async () => { await ask("DELETE", "/api/watch"); await refresh(); }); });
$("check").addEventListener("click", (e) => act(e.target, async () => {
  await ask("POST", "/api/check");
  $("state").textContent = "Checking";
  await new Promise((r) => setTimeout(r, 6000));      // a check takes a few seconds
  await refresh();
}));
$("turn-on").addEventListener("click", (e) => act(e.target, async () => { await ask("POST", "/api/test", { phone: await phone() }); say("Alerts are on. A test is on its way.", false); }));
$("test").addEventListener("click", (e) => act(e.target, async () => { await ask("POST", "/api/test", { phone: await phone() }); say("Sent. It should arrive in a few seconds.", false); }));

let install;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e; $("install").hidden = false; });
addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").addEventListener("click", () => install.prompt());

document.addEventListener("visibilitychange", quietly);
setInterval(() => { if (!$("watching").hidden) quietly(); }, 20_000);

fillLast();
if (saved("passcode") === null) { say(""); show("enter"); }
else refresh().then(() => $("message").textContent === "Loading" && say(""), (e) => say(e.message));
