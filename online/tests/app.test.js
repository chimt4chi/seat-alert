// Runs the finished app with stand-ins for RailKit and the notification service. Nothing here contacts RailKit, Google or IRCTC.
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { decrypt } from "http_ece";
import { departure, readTrip } from "../public/trip.js";

const ROOT = join(import.meta.dirname, ".."), OUT = mkdtempSync(join(tmpdir(), "seat-alert-"));
const PASSCODE = "for tests only é";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (handler) => new Promise((done) => { const s = createServer(handler).listen(0, "127.0.0.1", () => done(s)); });
const bytes = async (req) => { const parts = []; for await (const part of req) parts.push(part); return Buffer.concat(parts); };
const body = async (req) => JSON.parse(await bytes(req));
const seats = (words) => ({ success: true, data: { availability: Object.entries(words).map(([travelClass, rawStatus]) => ({ travelClass, rawStatus })) } });
const trip = (more) => {
  const t = new Date(Date.now() + 5.5 * 3600_000 + 3 * 3600_000).toISOString();      // leaves 3 hours from now, in India
  return { train: "12191", start: "NZM", end: "GWL", day: t.slice(0, 10), leaves: t.slice(11, 16), classes: ["SL", "3A"], people: 1, every: 30, now: true, ...more };
};
async function until(what, ready, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) { const r = await ready(); if (r) return r; }
  throw new Error(`Waited too long for: ${what}`);
}

const opened = [];
async function app(settings = {}) {
  const a = { answer: seats({}), checks: [], trains: [], alerts: [], tries: 0, service: 201, log: "" };
  const railkit = await listen(async (req, res) => { const q = await body(req); (q.about === "train" ? a.trains : a.checks).push(q); res.end(JSON.stringify(q.about === "train" ? a.train : a.answer)); });
  // Plays the phone and Google's service: it opens each message with the phone's own keys, as Chrome does.
  const curve = createECDH("prime256v1"), auth = randomBytes(16);
  const push = await listen(async (req, res) => {
    const sealed = await bytes(req);
    a.tries++;
    if (a.service === 201) a.alerts.push({ ...JSON.parse(decrypt(sealed, { version: "aes128gcm", privateKey: curve, authSecret: auth })), headers: req.headers });
    res.writeHead(a.service).end();
  });
  a.phone = { endpoint: `http://127.0.0.1:${push.address().port}/send/abc`, keys: { p256dh: curve.generateKeys("base64url"), auth: auth.toString("base64url") } };
  a.watch = (more) => a.ask("POST", "/api/watch", { trip: trip(more), phone: a.phone });
  const spare = await listen(() => {}), port = spare.address().port;
  await new Promise((r) => spare.close(r));
  const env = { ...process.env, PORT: port, HOST: "127.0.0.1", WORKFLOW_LOCAL_DATA_DIR: mkdtempSync(join(OUT, "data-")), PASSCODE,
    RAILKIT_API_KEY: `http://127.0.0.1:${railkit.address().port}`, TEST_PUSH: `http://127.0.0.1:${push.address().port}/`, ...settings };
  const server = spawn(process.execPath, [join(OUT, "server", "index.mjs")], { env, cwd: OUT });
  for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { a.log += d; });
  opened.push(() => { server.kill(); for (const s of [railkit, push]) { s.close(); s.closeAllConnections(); } });
  a.ask = async (method, path, send, passcode = PASSCODE) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, body: send && JSON.stringify(send), headers: passcode === null ? {} : { authorization: `Bearer ${encodeURIComponent(passcode)}` } });
    return { status: r.status, headers: r.headers, text: await r.clone().text(), json: await r.json().catch(() => null) };
  };
  a.checked = async (n, seen = 0) => {      // `seen` is the time of the result before this one
    await until(`check ${n}\n${a.log}`, () => a.checks.length >= n);
    return until("the result", async () => { const w = (await a.ask("GET", "/api/watch")).json; return (!w.trip || (w.at > seen && w.next > w.at)) && w; });
  };
  a.again = async (answer) => {
    a.answer = answer;
    const n = a.checks.length, { at } = (await a.ask("GET", "/api/watch")).json;
    assert.equal((await a.ask("POST", "/api/check")).status, 200);
    return a.checked(n + 1, at);
  };
  await until("the server", () => a.ask("GET", "/").then(() => true, () => false));
  return a;
}

before(() => {
  const run = (cmd, more) => execSync(cmd, { cwd: ROOT, stdio: "pipe", env: { ...process.env, ...more } });
  try {
    run("node pack.js tests/fake-railkit.js");
    run("npx nitro build", { NITRO_PRESET: "node-server" });
    cpSync(join(ROOT, ".output"), OUT, { recursive: true });
  } finally {      // never leave the stand-in where it could be put online
    rmSync(join(ROOT, ".output"), { recursive: true, force: true });
    run("node pack.js");
  }
});
after(() => { opened.forEach((close) => close()); return wait(300).then(() => rmSync(OUT, { recursive: true, force: true, maxRetries: 5 })); });

describe("the finished app", { concurrency: true }, () => {
  test("only answers with the passcode", async () => {
    const a = await app();
    await Promise.all([["GET", "/api/watch"], ["POST", "/api/watch"], ["DELETE", "/api/watch"], ["POST", "/api/check"], ["POST", "/api/test"], ["GET", "/api/train?number=12191"], ["GET", "/API/watch"], ["GET", "//api/watch"], ["GET", "/%61pi/watch"]]
      .flatMap(([method, path]) => [null, "", "nope"].map(async (wrong) => {
        const r = await a.ask(method, path, method === "POST" ? { trip: trip(), phone: a.phone } : undefined, wrong);
        assert.ok(r.status >= 400, `${method} ${path} with ${wrong} gave ${r.status}`);
        assert.ok(!r.text.includes("trip\":"), path);
      })));
    assert.equal(a.checks.length + a.trains.length + a.tries, 0);
    const { pushKey, ...rest } = (await a.ask("GET", "/api/watch")).json;
    assert.deepEqual([pushKey.length, rest], [87, { trip: null, ended: "" }]);
    const page = await a.ask("GET", "/", undefined, null);
    assert.match(page.text, /Seat Alert/);
    assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
  });

  test("says what is not set up", async () => {
    const [none, short] = await Promise.all([app({ PASSCODE: "", RAILKIT_API_KEY: "" }), app({ PASSCODE: "short" })]);
    assert.match((await none.ask("GET", "/api/watch")).json.message, /PASSCODE, RAILKIT_API_KEY/);
    assert.match((await short.ask("GET", "/api/watch", undefined, "short")).json.message, /too short/);
  });

  test("watches, tells you once per opening, and stops", async () => {
    const a = await app();
    assert.match((await a.watch({ train: "12" })).json.message, /5 digits/);
    a.answer = seats({ SL: "GNWL12/WL4" });
    assert.equal((await a.watch()).status, 200);
    let w = await a.checked(1);
    assert.equal(w.last, "SL=GNWL12/WL4;3A=");
    assert.equal(w.trip.train, "12191");
    assert.equal((await a.watch()).status, 409);
    for (const inside of ["webhook/seat-alert", "flow"])      // the workflow library's own addresses take nothing from outside
      assert.ok((await a.ask("POST", `/.well-known/workflow/v1/${inside}`, {}, null)).status >= 400, inside);
    assert.equal(a.alerts.length, 0);

    // RailKit's process gets the trip and the key, and nothing else.
    const [y, m, d] = trip().day.split("-"), seen = a.checks[0];
    assert.deepEqual(seen.asked, ["12191", "NZM", "GWL", `${d}-${m}-${y}`, "GN"]);
    assert.deepEqual(seen.tried, { read: "ERR_ACCESS_DENIED", write: "ERR_ACCESS_DENIED", start: "ERR_ACCESS_DENIED" });
    assert.ok(!seen.env.some((n) => /PASSCODE|PUSH|WORKFLOW|VERCEL/.test(n)), seen.env.join());
    assert.ok(!existsSync(join(OUT, "planted.txt")));

    await a.again(seats({ SL: "GNWL12/WL4", "3A": "CURR_AVBL-0002" }));
    assert.equal(a.alerts.length, 1);
    assert.equal(a.alerts[0].title, "Seats on 12191: 3A");
    assert.match(a.alerts[0].text, /3A: 2 seats \(current booking\)/);
    assert.equal(a.alerts[0].open, "https://www.irctc.co.in/nget/train-search");
    assert.equal(a.alerts[0].headers.urgency, "high");

    // Google only delivers messages signed with the key that the phone was given.
    const [, token, key] = a.alerts[0].headers.authorization.match(/^vapid t=(\S+), k=(\S+)$/), [head, claims, sign] = token.split("."), raw = Buffer.from(key, "base64url");
    assert.equal(key, (await a.ask("GET", "/api/watch")).json.pushKey);
    const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") } });
    assert.ok(verify("sha256", `${head}.${claims}`, { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sign, "base64url")));
    assert.equal(JSON.parse(Buffer.from(claims, "base64url")).aud, new URL(a.phone.endpoint).origin);
    await a.again(seats({ "3A": "CURR_AVBL-0001" }));
    await a.again(seats({ "3A": "NOT AVAILABLE" }));
    assert.equal(a.alerts.length, 1);
    await a.again(seats({ "3A": "CURR_AVBL-0001" }));
    assert.equal(a.alerts.length, 2);

    assert.equal((await a.ask("DELETE", "/api/watch")).status, 200);
    await until("the watch to stop", async () => (await a.ask("GET", "/api/watch")).json.trip === null);
    const n = a.checks.length;
    assert.equal((await a.ask("POST", "/api/check")).status, 409);
    await wait(1500);
    assert.equal(a.checks.length, n);
    assert.equal((await a.watch()).status, 200);      // and it can start again
    await a.checked(n + 1);
  });

  test("tells you when checks fail, and when they work again", async () => {
    const a = await app(), oops = { success: false, error: "Internal server error", statusCode: 500 };
    a.answer = oops;
    const { run } = (await a.watch()).json;
    assert.match((await a.checked(1)).problem, /Internal server error/);
    await a.again(oops);
    assert.equal(a.alerts.length, 0);
    await a.again(oops);
    await a.again(oops);
    assert.deepEqual(a.alerts.map((x) => x.title), ["Seat Alert can't check right now"]);
    assert.equal((await a.again(seats({}))).problem, "");
    assert.equal(a.alerts[1].title, "Seat Alert is checking again");
    a.answer = { success: false, error: "Usage limit exceeded", statusCode: 429 };
    await a.ask("POST", "/api/check");
    await until("the last alert", () => a.alerts.length === 3);
    assert.match(a.alerts[2].text, /plan's limit is reached/);
    await until("the watch to end", async () => (await a.ask("GET", "/api/watch")).json.trip === null);
    const ended = async (run) => (await a.ask("GET", `/api/watch?run=${run}`)).json.ended;
    assert.match(await ended(run), /Seat Alert stopped\. RailKit says your plan's limit is reached/);
    assert.deepEqual([await ended("wrun_nope"), await ended("../x"), await ended("")], ["", "", ""]);
    assert.equal(a.checks.length, 6);      // one request to RailKit per check, never a hidden retry
  });

  test("tries again if an alert does not go through", async () => {
    const a = await app();
    a.service = 500;
    assert.match((await a.ask("POST", "/api/test", { phone: a.phone })).json.message, /answered 500/);
    a.answer = seats({ SL: "CURR_AVBL-0005" });
    await a.watch();
    await until("the failure to show", async () => /did not reach your phone/.test((await a.ask("GET", "/api/watch")).json.problem), 60_000);
    assert.equal(a.tries, 6);
    a.service = 201;
    await a.again(seats({ SL: "CURR_AVBL-0005" }));
    assert.equal(a.alerts.length, 1);
    assert.equal((await a.ask("POST", "/api/test", { phone: a.phone })).status, 200);
    assert.equal(a.alerts.length, 2);
  });

  test("only sends alerts to a phone's own address, and gives up if alerts were turned off", async () => {
    const a = await app();
    for (const phone of [undefined, {}, { ...a.phone, endpoint: "http://169.254.169.254/x" }, { ...a.phone, endpoint: "https://fcm.googleapis.com.evil.example/x" }, { endpoint: a.phone.endpoint }]) {
      assert.match((await a.ask("POST", "/api/watch", { trip: trip(), phone })).json.message, /Turn on alerts/);
      assert.equal((await a.ask("POST", "/api/test", { phone })).status, 502);
    }
    assert.equal(a.tries, 0);
    a.service = 410;
    a.answer = seats({ SL: "CURR_AVBL-0005" });
    await a.watch();
    assert.match((await a.checked(1)).problem, /did not reach your phone/);
    assert.equal(a.tries, 1);
  });

  test("finds a train's stations", async () => {
    const a = await app(), stop = (stnCode, stnName, departure) => ({ stnCode, stnName, departure });
    a.train = { success: true, data: { trainInfo: { train_name: "TEST EXP" }, route: [stop("NZM", "NIZAMUDDIN", "14:05"), stop("GWL", "GWALIOR", "--")] } };
    assert.deepEqual((await a.ask("GET", "/api/train?number=12191")).json, { name: "Test Exp", stops: [{ code: "NZM", name: "Nizamuddin", leaves: "14:05" }, { code: "GWL", name: "Gwalior", leaves: "" }] });
    assert.deepEqual(a.trains[0].asked, ["12191"]);
    a.train = { success: false, error: "Train not found" };
    assert.match((await a.ask("GET", "/api/train?number=99999")).json.message, /Train not found/);
    assert.equal((await a.ask("GET", "/api/train?number=1")).status, 400);
    assert.equal(a.trains.length, 2);
  });

  test("wakes up by itself and finishes when the train leaves", async () => {
    const a = await app();
    const t = new Date(Date.now() + 5.5 * 3600_000 + 68_000).toISOString();
    const soon = trip({ day: t.slice(0, 10), leaves: t.slice(11, 16), every: 2 }), leaves = departure(readTrip(soon, Date.now()));
    await a.watch(soon);
    assert.equal((await a.checked(1)).next, leaves);
    await until("the end", () => a.alerts.length, 90_000);
    assert.ok(Date.now() >= leaves && Date.now() < leaves + 10_000);
    assert.equal(a.alerts[0].title, "Seat Alert has finished");
    assert.equal(a.checks.length, 1);
  });
});
