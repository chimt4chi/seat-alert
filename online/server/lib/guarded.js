import { createHash, timingSafeEqual } from "node:crypto";
import { defineHandler, HTTPError } from "nitro/h3";

const NEEDED = ["PASSCODE", "RAILKIT_API_KEY"];
const hash = (s) => createHash("sha256").update(s).digest();

/** Runs `work` only with the right passcode. Without it, anyone who finds the address could see your trip and use up your RailKit checks. */
export const guarded = (work) => defineHandler(async (event) => {
  const missing = NEEDED.filter((name) => !process.env[name]);
  if (missing.length) throw new HTTPError({ status: 503, message: `Not set up yet. Missing on Vercel: ${missing.join(", ")}.` });
  if (process.env.PASSCODE.length < 10) throw new HTTPError({ status: 503, message: "The passcode set on Vercel is too short. Use at least 10 characters." });
  const given = (event.req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!timingSafeEqual(hash(given), hash(encodeURIComponent(process.env.PASSCODE)))) {      // headers can't carry every letter, so the page encodes it
    await new Promise((r) => setTimeout(r, 1000));      // slows down guessing
    throw new HTTPError({ status: 401, message: "Wrong passcode." });
  }
  return work(event);
});
