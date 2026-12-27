import type { Category, ExtensionKey, LicenseStatus, MaterialRecord, ProvenanceTier } from "@oma/schemas";
import { domainsOf, FIELD_BY_KEY } from "./fields.ts";

export interface Query {
  q?: string; category?: Category[]; tier?: ProvenanceTier[]; license?: LicenseStatus[]; source?: string[];
  /** Records must carry every listed domain. */
  domain?: ExtensionKey[];
  hazard?: ("orange" | "red" | "purple" | "none_listed")[];
  sort?: string; order?: "asc" | "desc"; limit?: number; cursor?: string;
}
export type FacetName = "category" | "tier" | "license" | "source" | "domain" | "hazard";
export interface Page { items: MaterialRecord[]; total: number; next_cursor: string | null; facets: Record<FacetName, Record<string, number>> }

const FACETS: Record<FacetName, (r: MaterialRecord) => string[]> = {
  category: (r) => [r.category], tier: (r) => [r.provenance.tier], license: (r) => [r.license.status],
  source: (r) => [r.provenance.source_id], domain: domainsOf,
  // Records without health data are not "none listed": they simply have no health data.
  hazard: (r) => (r.health_ieq ? [r.health_ieq.highest_hazard_band ?? "none_listed"] : []),
};
const FACET_NAMES = Object.keys(FACETS) as FacetName[];
export const MAX_LIMIT = 100;
export class BadQueryError extends Error {}

type SortValue = string | number | null;
interface Cursor { v: SortValue; id: string; k: string }
const encode = (c: Cursor) => btoa(encodeURIComponent(JSON.stringify(c))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function decode(raw: string, key: string): Cursor {
  let c: unknown;
  try { c = JSON.parse(decodeURIComponent(atob(raw.replace(/-/g, "+").replace(/_/g, "/")))); } catch { throw new BadQueryError("The cursor is not valid."); }
  const o = c as Partial<Cursor> | null;
  if (typeof o !== "object" || o === null || typeof o.id !== "string" || !(o.v === null || typeof o.v === "string" || typeof o.v === "number")) throw new BadQueryError("The cursor is not valid.");
  if (o.k !== key) throw new BadQueryError("The cursor belongs to a different sort order.");
  return o as Cursor;
}

function matches(r: MaterialRecord, query: Query, terms: string[], skip?: FacetName): boolean {
  if (terms.length) {
    const hay = `${r.name} ${r.id} ${r.category.replaceAll("_", " ")} ${r.provenance.source_title}`.toLowerCase();
    if (!terms.every((t) => hay.includes(t))) return false;
  }
  return FACET_NAMES.every((f) => {
    const wanted = query[f] as string[] | undefined;
    if (f === skip || !wanted?.length) return true;
    const have = FACETS[f](r);
    return f === "domain" ? wanted.every((w) => have.includes(w)) : wanted.some((w) => have.includes(w));
  });
}

/** Filter, facet, sort and page with a keyset cursor. Records without the sort value always come last. */
export function queryMaterials(all: readonly MaterialRecord[], query: Query): Page {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(query.limit ?? 25) || 25));
  const sort = query.sort ?? "name", dir = query.order === "desc" ? -1 : 1;
  const field = FIELD_BY_KEY.get(sort);
  if (sort !== "name" && !field) throw new BadQueryError(`Unknown sort field: ${sort}`);
  const terms = (query.q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 12);
  const value = (r: MaterialRecord): SortValue => (field ? field.get(r) ?? null : r.name.toLowerCase());
  const compare = (a: { v: SortValue; id: string }, b: { v: SortValue; id: string }): number => {
    if (a.v === null || b.v === null) { if (a.v !== b.v) return a.v === null ? 1 : -1; }
    else if (a.v !== b.v) return (a.v < b.v ? -1 : 1) * dir;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };
  const hits = all.filter((r) => matches(r, query, terms)).map((r) => ({ r, v: value(r), id: r.id })).sort(compare);
  const facets = Object.fromEntries(FACET_NAMES.map((f) => {
    const counts: Record<string, number> = {};
    // Any-of facets count as if their own filter were off, so other choices stay visible.
    for (const r of all) if (matches(r, query, terms, f === "domain" ? undefined : f)) for (const v of FACETS[f](r)) counts[v] = (counts[v] ?? 0) + 1;
    return [f, counts];
  })) as Page["facets"];
  const key = `${sort}:${dir}`;
  let start = 0;
  if (query.cursor) {
    const c = decode(query.cursor, key);
    start = hits.findIndex((h) => compare(h, c) > 0);
    if (start < 0) start = hits.length;
  }
  const page = hits.slice(start, start + limit), last = page.at(-1);
  return { items: page.map((h) => h.r), total: hits.length, facets, next_cursor: last && start + limit < hits.length ? encode({ v: last.v, id: last.id, k: key }) : null };
}
