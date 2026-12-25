import { FatalError, getStepMetadata, RetryableError, setAttributes, sleep } from "workflow";
import { begins, clock, compare, departure, nextCheck, title, understand } from "../public/trip.js";
import { tellPhone } from "../server/lib/push.js";
import { askSeats } from "../server/lib/railkit.js";

const FAILS = 3;      // tell you after this many failed checks in a row, so silence never looks like "no seats"

/** Checks one train until it leaves, and alerts the phone that started it. It costs nothing while it sleeps, and carries on after a crash or a new version. */
export async function watchSeats(trip, phone) {
  "use workflow";
  const tell = (heading, text, seats) => sendAlert(phone, heading, text, seats).then(() => true, () => false);
  const end = async (heading, text) => {
    await setAttributes({ ended: short(`${heading}. ${text}`) });      // for the page
    await tell(heading, text, false);
  };
  let open = {}, fails = 0;
  let due = begins(trip, Date.now());
  for (;;) {
    await setAttributes({ next: String(due) });
    if (due > Date.now()) await sleep(new Date(due));
    if (Date.now() >= departure(trip)) {
      return end("Seat Alert has finished", `${title(trip)}\nThe departure time has passed, so I stopped checking.`);
    }

    let { seats, problem, final } = await check(trip).catch(() => ({ problem: "The check was cut off.", final: false }));
    if (final) return end("Seat Alert stopped", `${problem}\n${title(trip)}`);
    if (seats) {
      if (fails >= FAILS) await tell("Seat Alert is checking again", title(trip), false);
      fails = 0;
      const now = compare(trip, open, seats);
      const told = !now.news.length || await tell(`Seats on ${trip.train}: ${now.news.map((n) => n.split(":")[0]).join(", ")}`,
        `${now.news.join("\n")}\n${title(trip)}\nBook on IRCTC soon, they can go in minutes.`, true);
      if (told) open = now.open;      // if the alert did not get through, the next check tries again
      else problem = "Seats are open, but the alert did not reach your phone.";
      await setAttributes({ last: now.line, at: String(Date.now()), problem: problem ?? "" });
    } else {
      fails += 1;
      if (fails === FAILS) await tell("Seat Alert can't check right now", `${FAILS} checks in a row failed, so you could be missing seats. I'll keep trying.\n${problem}`, false);
      await setAttributes({ at: String(Date.now()), problem: short(problem) });
    }
    due = nextCheck(trip, Date.now());
  }
}

const short = (text) => text.replace(/[^ -~]+/g, " ").slice(0, 250);      // what the run's notes can hold

async function check(trip) {
  "use step";
  const found = understand(await askSeats(trip));
  console.log(`${clock(Date.now())} ${trip.train}`, JSON.stringify(found));
  return found;
}
check.maxRetries = 0;       // each try uses up one of your RailKit checks

async function sendAlert(phone, heading, text, seats) {
  "use step";
  await tellPhone(phone, heading, text, seats).catch((e) => {
    if (e.gone) throw new FatalError(e.message);
    throw new RetryableError(e.message, { retryAfter: getStepMetadata().attempt ** 2 * 1000 });
  });
}
sendAlert.maxRetries = 4;       // after 1, 4, 9 and 16 seconds
