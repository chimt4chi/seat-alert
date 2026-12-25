import { getWorld } from "workflow/runtime";
import { current } from "../lib/current.js";
import { guarded } from "../lib/guarded.js";
import { pushKeys } from "../lib/push.js";

const notes = async (run) => (await (await getWorld()).runs.get(run, { resolveData: "none" })).attributes ?? {};

// The watch that is running. If there is none, `ended` says why the one you started last (`?run=`) is over.
export default guarded(async (event) => {
  const hook = await current(), pushKey = pushKeys().publicKey;
  if (!hook) {
    const run = event.url.searchParams.get("run");
    const { ended = "" } = /^wrun_\w+$/.test(run) ? await notes(run).catch(() => ({})) : {};
    return { pushKey, trip: null, ended };
  }
  const a = await notes(hook.runId);
  return { pushKey, trip: await hook.metadata, next: Number(a.next) || null, at: Number(a.at) || null, last: a.last ?? "", problem: a.problem ?? "" };
});
