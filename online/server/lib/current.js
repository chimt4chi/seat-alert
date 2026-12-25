import { getHookByToken } from "workflow/api";
import { HookNotFoundError } from "workflow/errors";

export const TOKEN = "seat-alert";      // only one run can hold it, so there is never more than one watch

/** The watch that is running now, or null. */
export async function current() {
  try {
    return await getHookByToken(TOKEN);
  } catch (e) {
    if (HookNotFoundError.is(e)) return null;
    throw e;
  }
}
