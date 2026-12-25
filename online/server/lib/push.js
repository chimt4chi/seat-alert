import { createECDH, hkdfSync } from "node:crypto";
import { generateRequestDetails } from "web-push";

const IRCTC = "https://www.irctc.co.in/nget/train-search";
const SERVICES = /^https:\/\/(fcm\.googleapis\.com|[\w-]+\.push\.services\.mozilla\.com|[\w.-]+\.notify\.windows\.com|web\.push\.apple\.com)\//;

/** Browsers only take messages signed with this app's own keys. They are worked out from the RailKit key, so there is nothing more to set up. */
export function pushKeys() {
  const curve = createECDH("prime256v1");
  curve.setPrivateKey(Buffer.from(hkdfSync("sha256", process.env.RAILKIT_API_KEY, "seat-alert", "push keys", 32)));
  return { publicKey: curve.getPublicKey("base64url"), privateKey: curve.getPrivateKey("base64url") };
}

/** Returns the address the browser gave for its notifications, or throws if it isn't one. */
export function readPhone(phone) {
  const { endpoint, keys } = phone ?? {}, test = process.env.TEST_PUSH;
  if (typeof endpoint !== "string" || !(SERVICES.test(endpoint) || (test && endpoint.startsWith(test))) || typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string")
    throw new Error("Turn on alerts on this phone first.");
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

/** Sends one notification. Throws if it was not taken; `gone` on the error means that alerts were turned off on that phone. */
export async function tellPhone(phone, title, text, seats) {
  const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const request = generateRequestDetails(phone, JSON.stringify({ title, text, ...(seats && { open: IRCTC }) }), {
    vapidDetails: { subject: site ? `https://${site}` : "mailto:nobody@example.com", ...pushKeys() },
    TTL: seats ? 3600 : 86400, urgency: "high",      // "high" wakes a sleeping phone
  });
  const r = await fetch(request.endpoint, { method: "POST", headers: request.headers, body: request.body, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw Object.assign(new Error(`the notification service answered ${r.status}`), { gone: r.status === 404 || r.status === 410 });
}
