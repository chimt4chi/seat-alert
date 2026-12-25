import { HTTPError } from "nitro/h3";
import { readTrain } from "../../public/trip.js";
import { guarded } from "../lib/guarded.js";
import { askTrain } from "../lib/railkit.js";

// A train's name and stops, so that nobody has to know station codes. Uses one RailKit request.
export default guarded(async (event) => {
  const train = event.url.searchParams.get("number") ?? "";
  if (!/^\d{5}$/.test(train)) throw new HTTPError({ status: 400, message: "The train number has 5 digits, like 12191." });
  const found = readTrain(await askTrain(train));
  if (found.problem) throw new HTTPError({ status: 502, message: found.problem });
  return found;
});
