import type { MaterialRecord } from "../packages/schemas/src/index.ts";
import { BadQueryError, queryMaterials, type Query } from "../packages/models/src/query.ts";

export interface Env {
  ASSETS: Fetcher;
  /** Optional. Bulk shards; without it, /shards serves only the small sets bundled as static assets. */
  SHARDS?: R2Bucket;
}

const SHARD_PATH = /^\/shards\/([a-z0-9][a-z0-9-]*\/(?:[A-Za-z0-9_-]+=[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:parquet|json)|index\.json)$/;
const SECURITY = { "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" };

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...SECURITY, "Cache-Control": status === 200 ? "public, max-age=300" : "no-store", ...extra } });

let cache: Promise<MaterialRecord[]> | undefined;
function materials(env: Env, origin: string): Promise<MaterialRecord[]> {
  cache ??= env.ASSETS.fetch(new Request(`${origin}/data/materials.json`))
    .then((r) => { if (!r.ok) throw new Error(`seed data returned ${r.status}`); return r.json<MaterialRecord[]>(); })
    .catch((e: unknown) => { cache = undefined; throw e; });
  return cache;
}

const LISTS = ["category", "tier", "license", "source", "domain", "hazard"] as const;
const SCALARS = ["q", "sort", "order", "cursor"] as const;
export function parseQuery(p: URLSearchParams): Query {
  const known = new Set<string>([...LISTS, ...SCALARS, "limit"]);
  for (const k of p.keys()) if (!known.has(k)) throw new BadQueryError(`Unknown parameter: ${k}`);
  const out: Record<string, unknown> = {};
  for (const k of LISTS) { const v = p.getAll(k).flatMap((x) => x.split(",")).filter(Boolean); if (v.length) out[k] = v; }
  for (const k of SCALARS) { const v = p.get(k); if (v) out[k] = v.slice(0, 2000); }
  if (out.order && out.order !== "asc" && out.order !== "desc") throw new BadQueryError("order must be asc or desc");
  const limit = p.get("limit");
  if (limit) { if (!/^\d{1,3}$/.test(limit)) throw new BadQueryError("limit must be a whole number up to 100"); out.limit = Number(limit); }
  return out as Query;
}

/** One byte range, as sent by Parquet readers. Returns null when absent, "invalid" when it cannot be served. */
export function parseRange(header: string | null, size: number): { offset: number; length: number } | null | "invalid" {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return "invalid";
  let start: number, end: number;
  if (!m[1]) { const n = Number(m[2]); if (n === 0) return "invalid"; start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  return start >= size || start > end ? "invalid" : { offset: start, length: end - start + 1 };
}

async function shard(request: Request, env: Env, key: string): Promise<Response> {
  const head = await env.SHARDS?.head(key);
  if (!head) return bundled(request, env);
  const headers = new Headers(SECURITY);
  headers.set("ETag", head.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Type", key.endsWith(".json") ? "application/json" : "application/vnd.apache.parquet");
  // Shard names are never reused for new bytes within a published dataset; manifests are.
  headers.set("Cache-Control", key.endsWith(".parquet") ? "public, max-age=86400" : "public, max-age=60");
  headers.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, ETag, Accept-Ranges");
  if (request.headers.get("If-None-Match") === head.httpEtag) return new Response(null, { status: 304, headers });
  const range = parseRange(request.headers.get("Range"), head.size);
  if (range === "invalid") { headers.set("Content-Range", `bytes */${head.size}`); return new Response(null, { status: 416, headers }); }
  headers.set("Content-Length", String(range ? range.length : head.size));
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`);
  if (request.method === "HEAD") return new Response(null, { status: range ? 206 : 200, headers });
  // onlyIf keeps a range from being cut out of a newer object than the size above describes.
  const object = await env.SHARDS!.get(key, { ...(range ? { range } : {}), onlyIf: { etagMatches: head.etag } });
  if (!object || !("body" in object)) return json({ error: "The object changed while it was being read. Try again." }, 409);
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

/**
 * Serves the small sets shipped as static assets. Assets ignore Range, so ranges are cut here.
 * They also answer unknown paths with index.html (SPA fallback); that must not pass for a shard.
 */
async function bundled(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url), headers = new Headers(request.headers), wanted = headers.get("Range");
  headers.delete("Range");
  // The asset server redirects "=" to its encoded form; asking for that form directly avoids the redirect.
  url.pathname = url.pathname.replaceAll("=", "%3D");
  const res = await env.ASSETS.fetch(new Request(url, { method: request.method, headers }));
  if (res.ok && res.headers.get("Content-Type")?.includes("text/html")) return json({ error: "Shard not found" }, 404);
  const out = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY)) out.set(k, v);
  if (!res.ok || !wanted || request.method === "HEAD") return new Response(res.body, { status: res.status, headers: out });
  const body = await res.arrayBuffer(), range = parseRange(wanted, body.byteLength);
  out.set("Accept-Ranges", "bytes");
  out.delete("Content-Length");
  if (range === null || range === "invalid") { out.set("Content-Range", `bytes */${body.byteLength}`); return new Response(null, { status: 416, headers: out }); }
  out.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${body.byteLength}`);
  return new Response(body.slice(range.offset, range.offset + range.length), { status: 206, headers: out });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...SECURITY, "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS", "Access-Control-Allow-Headers": "Range, If-None-Match", "Access-Control-Max-Age": "86400" } });
    if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Method not allowed" }, 405, { Allow: "GET, HEAD, OPTIONS" });
    try {
      if (url.pathname === "/api/health") return json({ ok: true, records: (await materials(env, url.origin)).length, bulk_storage: env.SHARDS ? "r2" : "bundled_only" }, 200, { "Cache-Control": "no-store" });
      if (url.pathname === "/api/materials") return json(queryMaterials(await materials(env, url.origin), parseQuery(url.searchParams)));
      const one = /^\/api\/materials\/([a-z0-9._-]{3,128})$/.exec(url.pathname);
      if (one) { const r = (await materials(env, url.origin)).find((x) => x.id === one[1]); return r ? json(r) : json({ error: "No record has this id" }, 404); }
      if (url.pathname.startsWith("/shards/")) {
        const match = SHARD_PATH.exec(url.pathname.replaceAll("%3D", "="));
        return match && !url.pathname.includes("..") ? await shard(request, env, match[1]!) : json({ error: "Not a shard path" }, 400);
      }
      return json({ error: "Not found" }, 404);
    } catch (e) {
      if (e instanceof BadQueryError) return json({ error: e.message }, 400);
      console.error(e);
      return json({ error: "Something went wrong on the server." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
