// Copies the shared engine into the skill so the published folder is self-contained.
// `node build.mjs --check` exits non-zero if the bundled copy is stale (use in CI).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(here, "../packages/core/src/index.js");
const target = path.resolve(here, "echo-compliance/scripts/lib/core.mjs");
const header = "// GENERATED from packages/core/src/index.js by skill/build.mjs — do not edit here.\n";
const expected = header + fs.readFileSync(source, "utf8");

if (process.argv.includes("--check")) {
  const current = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
  if (current !== expected) {
    console.error("Bundled core is stale. Run: npm run build -w skill");
    process.exit(1);
  }
  console.log("Bundled core is up to date.");
} else {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, expected);
  console.log(`Bundled core -> ${path.relative(process.cwd(), target)}`);
}
