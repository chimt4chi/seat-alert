import { HTTPError } from "nitro/h3";
import { guarded } from "../lib/guarded.js";
import { readPhone, tellPhone } from "../lib/push.js";

export default guarded(async (event) => {
  try {
    await tellPhone(readPhone((await event.req.json()).phone), "Alerts work", "Seat Alert will tell you here when seats open.", false);
  } catch (e) {
    throw new HTTPError({ status: 502, message: `The test was not sent: ${e.message}` });
  }
  return { ok: true };
});
