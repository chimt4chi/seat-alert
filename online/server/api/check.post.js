import { HTTPError } from "nitro/h3";
import { getRun } from "workflow/api";
import { current } from "../lib/current.js";
import { guarded } from "../lib/guarded.js";

// "Check now": ends the wait for the next check.
export default guarded(async () => {
  const hook = await current();
  if (!hook) throw new HTTPError({ status: 409, message: "Nothing is being watched." });
  for (let tries = 0; tries < 6; tries++) {      // just after a check, the next wait takes a moment to begin
    if ((await getRun(hook.runId).wakeUp()).stoppedCount) return { ok: true };
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new HTTPError({ status: 409, message: "It is checking already." });
});
