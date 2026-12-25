import { HTTPError } from "nitro/h3";
import { start } from "workflow/api";
import { HookConflictError } from "workflow/errors";
import { readTrip } from "../../public/trip.js";
import { watchSeats } from "../../workflows/watch.js";
import { TOKEN } from "../lib/current.js";
import { guarded } from "../lib/guarded.js";
import { readPhone } from "../lib/push.js";

export default guarded(async (event) => {
  let trip, phone;
  try {
    const asked = await event.req.json();
    trip = readTrip(asked.trip, Date.now());
    phone = readPhone(asked.phone);
  } catch (e) {
    throw new HTTPError({ status: 400, message: e.message });
  }
  try {
    const { runId } = await start(watchSeats, [trip, phone], { hook: { token: TOKEN, metadata: trip } });
    return { run: runId };
  } catch (e) {
    if (HookConflictError.is(e)) throw new HTTPError({ status: 409, message: "A watch is already running. Stop it first." });
    throw e;
  }
});
