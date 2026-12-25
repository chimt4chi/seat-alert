// One seat check through RailKit. watch.py starts this with no access to your files or other programs.
import { configure, getAvailabilityV2 } from "railkit";

const [train, from, to, day] = process.argv.slice(2);
let answer;
try {
  configure(process.env.RAILKIT_API_KEY);
  const r = await getAvailabilityV2(train, from, to, day, "GN");
  answer = { success: r?.success, error: r?.error, data: r?.data, statusCode: r?.statusCode };
} catch (e) {
  answer = { success: false, error: String(e?.message ?? e), statusCode: e?.statusCode };
}
process.stdout.write("\nRESULT " + JSON.stringify(answer) + "\n");
