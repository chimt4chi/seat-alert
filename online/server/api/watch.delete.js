import { getRun } from "workflow/api";
import { current } from "../lib/current.js";
import { guarded } from "../lib/guarded.js";

export default guarded(async () => {
  const hook = await current();
  if (hook) await getRun(hook.runId).cancel();
  return { ok: true };
});
