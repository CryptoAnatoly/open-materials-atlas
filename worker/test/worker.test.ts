import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worker, { parseRange } from "../index.ts";

const seed = readFileSync(new URL("../../apps/web/public/data/materials.json", import.meta.url), "utf8");
const bytes = new TextEncoder().encode("0123456789");
const assets = { fetch: async (r: Request) => new URL(r.url).pathname === "/data/materials.json" ? new Response(seed) : new Response("<html>", { headers: { "Content-Type": "text/html" } }) };
const meta = { size: 10, etag: "e", httpEtag: '"e"' };
const bucket = {
  head: async (k: string) => (k === "demo/category=a/part-1.parquet" ? meta : null),
  get: async (_: string, o: { range?: { offset: number; length: number } }) => ({ ...meta, body: bytes.slice(o.range?.offset ?? 0, o.range ? o.range.offset + o.range.length : 10) }),
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (path: string, init?: RequestInit, env: object = { ASSETS: assets, SHARDS: bucket }) => (worker.fetch as any)(new Request(`https://x.test${path}`, init), env) as Promise<Response>;

describe("worker", () => {
  it("answers queries and pages with a cursor", async () => {
    const a = await (await call("/api/materials?category=insulation&limit=5")).json();
    const b = await (await call(`/api/materials?category=insulation&limit=5&cursor=${a.next_cursor}`)).json();
    expect(a.items).toHaveLength(5);
    expect(a.items.map((r: { id: string }) => r.id)).not.toContain(b.items[0].id);
  });
  it.each(["/api/materials?nope=1", "/api/materials?cursor=x", "/api/materials?limit=-1", "/api/materials?sort=nope", "/shards/a/%2e%2e/b.parquet/x", "/shards/demo/x.exe"])("rejects %s", async (p) => expect([400, 404]).toContain((await call(p)).status));
  it("serves byte ranges from R2", async () => {
    const r = await call("/shards/demo/category=a/part-1.parquet", { headers: { Range: "bytes=-4" } });
    expect(r.status).toBe(206); expect(r.headers.get("Content-Range")).toBe("bytes 6-9/10"); expect(await r.text()).toBe("6789");
    expect((await call("/shards/demo/category=a/part-1.parquet", { headers: { Range: "bytes=99-" } })).status).toBe(416);
    expect((await call("/shards/demo/category=a/part-1.parquet", { headers: { "If-None-Match": '"e"' } })).status).toBe(304);
  });
  it("never passes the app shell off as a shard", async () => {
    expect((await call("/shards/none/manifest.json")).status).toBe(404);
    expect((await call("/shards/none/manifest.json", undefined, { ASSETS: assets })).status).toBe(404);
  });
  it("is read-only", async () => expect((await call("/api/materials", { method: "POST" })).status).toBe(405));
  it("cuts byte ranges out of bundled shards, which assets do not do", async () => {
    let asked = "";
    const ASSETS = { fetch: async (r: Request) => { asked = r.url; return new Response("PAR1-rest", { headers: { "Content-Type": "application/octet-stream" } }); } };
    const r = await call("/shards/demo/category=a/part-1.parquet", { headers: { Range: "bytes=0-3" } }, { ASSETS });
    expect([r.status, r.headers.get("Content-Range"), await r.text()]).toEqual([206, "bytes 0-3/9", "PAR1"]);
    expect(asked).toContain("category%3Da");
    expect((await call("/shards/demo/category=a/part-1.parquet", { headers: { Range: "bytes=99-" } }, { ASSETS })).status).toBe(416);
  });
  it("parses ranges", () => {
    expect(parseRange(null, 10)).toBeNull(); expect(parseRange("bytes=2-3", 10)).toEqual({ offset: 2, length: 2 });
    expect(parseRange("bytes=8-99", 10)).toEqual({ offset: 8, length: 2 });
    for (const bad of ["bytes=5-2", "bytes=-", "bytes=-0", "bytes=0-1,3-4", "items=0-1"]) expect(parseRange(bad, 10)).toBe("invalid");
  });
});
