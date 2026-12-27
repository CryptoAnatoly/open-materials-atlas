// Fails if excluded project names appear in tracked files or in the build.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Assembled from pieces so this file does not trip its own check.
const j = (...p) => p.join("");
const patterns = [new RegExp(j("Hygro", "Po"), "i"), new RegExp(j("\\bA", "NR\\b")), new RegExp(j("\\bL", "TI\\b")), new RegExp(j("\\bU", "PJV\\b"), "i"), new RegExp(j("\\bA", "BG\\b"))];
const BINARY = /\.(parquet|png|ico|woff2?)$/;
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const tracked = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter(Boolean);
const files = [...tracked, ...(existsSync("apps/web/dist") ? walk("apps/web/dist") : [])].filter((f) => existsSync(f) && !BINARY.test(f) && f !== "package-lock.json");
const hits = files.flatMap((f) => { const t = readFileSync(f, "utf8"); return patterns.filter((p) => p.test(f) || p.test(t)).map((p) => `${f}: ${p}`); });
if (hits.length) { console.error(hits.join("\n")); process.exit(1); }
console.log(`No excluded strings in ${files.length} files.`);
