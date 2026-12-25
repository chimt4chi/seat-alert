// Puts RailKit's package into one file, so that it can run in a locked process that can't open any files.
import { readFileSync, writeFileSync } from "node:fs";

const from = process.argv[2] ?? "node_modules/railkit/index.obfuscated.js";
writeFileSync(new URL("server/lib/railkit-code.js", import.meta.url), `export default "${readFileSync(from).toString("base64")}";\n`);
