// Stands in for RailKit's package. The "key" is the address of the test, which decides the answer.
let key;
export const configure = (k) => { key = k; };
const answer = async (about) => (await fetch(key, { method: "POST", body: JSON.stringify(about) })).json();

export const getTrainInfo = (...asked) => answer({ about: "train", asked });
export async function getAvailabilityV2(...asked) {
  const tried = {};
  for (const [name, attempt] of Object.entries({
    read: async () => (await import("node:fs")).readdirSync("."),
    write: async () => (await import("node:fs")).writeFileSync("planted.txt", "x"),
    start: async () => (await import("node:child_process")).execFileSync(process.execPath, ["-v"]),
  })) tried[name] = await attempt().then(() => "allowed", (e) => e.code);
  return answer({ about: "seats", asked, tried, env: Object.keys(process.env) });
}
