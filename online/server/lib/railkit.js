import { spawn } from "node:child_process";
import code from "./railkit-code.js";

// RailKit's code is scrambled, so nobody can read what it does. It runs in its own process that can't open files
// or start programs, and it is given only your key and the question, not this app's other settings.
const script = `
const railkit = await import("data:text/javascript;base64,${code}");
let answer;
try {
  railkit.configure(process.env.RAILKIT_API_KEY);
  const [name, ...about] = JSON.parse(process.env.ASK);
  const r = await railkit[name](...about);
  answer = { success: r?.success, error: r?.error, data: r?.data, statusCode: r?.statusCode };
} catch (e) {
  answer = { success: false, error: String(e?.message ?? e), statusCode: e?.statusCode };
}
process.stdout.write("\\nRESULT " + JSON.stringify(answer) + "\\n");
`;

function ask(...question) {
  const env = { RAILKIT_API_KEY: process.env.RAILKIT_API_KEY, ASK: JSON.stringify(question) };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;   // Windows needs it for the network
  return new Promise((done) => {
    const failed = (error) => done({ success: false, error });
    const node = spawn(process.execPath, ["--permission", "--no-warnings", "--input-type=module", "-"], { env, stdio: ["pipe", "pipe", "ignore"], timeout: 60_000, windowsHide: true });
    let out = "";
    node.stdout.setEncoding("utf8").on("data", (part) => { out += part; });
    node.on("error", (e) => failed(`its process did not start (${e.code})`));
    node.on("close", (exit, signal) => {
      const line = out.split("\n").find((l) => l.startsWith("RESULT "));
      if (line) done(JSON.parse(line.slice(7)));
      else failed(signal ? "it took more than a minute" : `its package did not answer (exit ${exit})`);
    });
    node.stdin.on("error", () => {});      // "close" reports it
    node.stdin.end(script);
  });
}

export const askSeats = ({ train, start, end, day }) => ask("getAvailabilityV2", train, start, end, day.split("-").reverse().join("-"), "GN");
export const askTrain = (train) => ask("getTrainInfo", train);
