#!/usr/bin/env node
// Smoke test for a running deployment: node scripts/smoke.mjs https://<worker>.<subdomain>.workers.dev
const base = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
const results = [];
async function check(name, path, init, test) {
  try {
    const res = await fetch(base + path, { ...init, signal: AbortSignal.timeout(20_000) });
    const problem = await test(res);
    results.push([!problem, name, problem || `status ${res.status}`]);
  } catch (e) { results.push([false, name, e.cause?.message ?? e.message]); }
}
const json = (res, want = 200) => (res.status !== want ? `status ${res.status}, expected ${want}` : !res.headers.get("content-type")?.includes("json") ? "not JSON" : "");
const bytes = (a) => new Uint8Array(a);

await check("App shell", "/", {}, async (r) => (r.ok && (await r.text()).includes('id="root"') ? "" : `status ${r.status} or no app shell`));
await check("Security headers", "/", {}, (r) => (r.headers.get("content-security-policy") && r.headers.get("x-content-type-options") === "nosniff" ? "" : "CSP or nosniff missing"));
await check("Deep link falls back to the app", "/for/engineers", { headers: { accept: "text/html", "sec-fetch-mode": "navigate" } }, async (r) => (r.ok && (await r.text()).includes('id="root"') ? "" : `status ${r.status}`));
await check("Seed data file", "/data/materials.json", {}, async (r) => json(r) || ((await r.json()).length > 0 ? "" : "empty"));
await check("Health", "/api/health", {}, async (r) => json(r));
let cursor;
await check("Materials API, first page", "/api/materials?limit=5&category=insulation", {}, async (r) => { const p = json(r); if (p) return p; const b = await r.json(); cursor = b.next_cursor; return b.items.length === 5 && b.items.every((m) => m.category === "insulation" && m.license.status && m.provenance.tier) ? "" : "wrong items"; });
await check("Materials API, next page", `/api/materials?limit=5&category=insulation&cursor=${encodeURIComponent(cursor ?? "")}`, {}, async (r) => { const p = json(r); return p || (cursor && (await r.json()).items.length === 5 ? "" : "cursor did not advance"); });
await check("Bad cursor is refused", "/api/materials?cursor=nope", {}, (r) => json(r, 400));
await check("Single record", "/api/materials/eplus-hamt-spruce", {}, async (r) => json(r) || ((await r.json()).id === "eplus-hamt-spruce" ? "" : "wrong record"));
await check("Unknown record", "/api/materials/not-a-record", {}, (r) => json(r, 404));
let shard;
await check("Shard manifest", "/shards/seed-open-directory/manifest.json", {}, async (r) => json(r) || ((await r.json()).total_rows > 0 ? "" : "no rows"));
await check("Manifest part", "/shards/seed-open-directory/manifest-00000.json", {}, async (r) => { const p = json(r); if (!p) shard = (await r.json()).shards[0]; return p; });
await check("Parquet byte range", `/shards/seed-open-directory/${shard?.path ?? "missing"}`, { headers: { range: "bytes=0-3" } }, async (r) => (r.status !== 206 ? `status ${r.status}, expected 206` : new TextDecoder().decode(bytes(await r.arrayBuffer())) === "PAR1" ? "" : "not Parquet"));
await check("Missing shard is a 404, not the app", "/shards/nope/manifest.json", {}, (r) => (r.status === 404 ? "" : `status ${r.status}`));

for (const [ok, name, note] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${note}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed against ${base}`);
process.exit(failed ? 1 : 0);
