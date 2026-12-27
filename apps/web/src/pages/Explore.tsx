import { compareRecords, disclosureTags, DOMAIN_LABELS, FIELD_BY_KEY, FIELDS, gwpPerKg, MAX_LIMIT, queryMaterials, recordsToCsv, toBibtex, type FacetName, type Query } from "@oma/models";
import type { MaterialRecord } from "@oma/schemas";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useData } from "../lib/data.tsx";
import { download, fmt, human, LICENSES, TIERS } from "../lib/format.ts";
import { CopyButton, Drawer, Help, PageHead, ProvenanceTags, Scroll } from "../ui/kit.tsx";

const FACETS: { key: FacetName; label: string }[] = [{ key: "category", label: "Category" }, { key: "domain", label: "Must include" }, { key: "tier", label: "Provenance" }, { key: "license", label: "Licence" }, { key: "source", label: "Source" }, { key: "hazard", label: "Highest listed hazard" }];
const facetLabel = (f: FacetName, v: string) => (f === "tier" ? TIERS[v]?.label : f === "license" ? LICENSES[v]?.label : f === "domain" ? DOMAIN_LABELS[v as keyof typeof DOMAIN_LABELS] : f === "source" ? v : human(v)) ?? v;
const show = (v: number | string | undefined) => (typeof v === "number" ? fmt(v) : v === undefined ? "No data" : human(v));

function toQuery(p: URLSearchParams, limit: number, cursor?: string): Query {
  const list = (k: string) => p.getAll(k);
  // Synthetic load-test rows are hidden unless their tier is asked for.
  const tier = list("tier").length ? list("tier") : Object.keys(TIERS).filter((t) => t !== "synthetic_smoke_test");
  const sort = p.get("sort") ?? "name";
  return { q: p.get("q") ?? "", category: list("category"), domain: list("domain"), tier, license: list("license"), source: list("source"), hazard: list("hazard"), sort: sort === "name" || FIELD_BY_KEY.has(sort) ? sort : "name", order: p.get("order") === "desc" ? "desc" : "asc", limit, cursor } as Query;
}

export default function Explore() {
  const data = useData();
  const [params, setParams] = useSearchParams();
  const compareIds = params.getAll("compare").filter((id) => data.byId.has(id)).slice(0, 4), openId = params.get("record");
  const filterKey = [...params].filter(([k]) => k !== "compare" && k !== "record").map((x) => x.join("=")).join("&");
  const [paging, setPaging] = useState<{ key: string; stack: string[] }>({ key: filterKey, stack: [] });
  const stack = paging.key === filterKey ? paging.stack : [];
  const cursor = stack.at(-1);
  const page = useMemo(() => queryMaterials(data.materials, toQuery(new URLSearchParams(filterKey ? params : ""), 25, cursor)), [data, filterKey, cursor]); // eslint-disable-line react-hooks/exhaustive-deps -- filterKey stands for the filter part of params
  const edit = (fn: (p: URLSearchParams) => void) => setParams((prev) => { const p = new URLSearchParams(prev); fn(p); return p; }, { replace: true });
  const toggle = (k: string, v: string) => edit((p) => { const has = p.getAll(k).includes(v), rest = p.getAll(k).filter((x) => x !== v); p.delete(k); for (const x of has ? rest : [...rest, v]) p.append(k, x); });
  const field = FIELD_BY_KEY.get(params.get("sort") ?? "");
  const columns = field && !["conductivity", "density", "gwp"].includes(field.key) ? [...["conductivity", "density", "gwp"].map((k) => FIELD_BY_KEY.get(k)!), field] : ["conductivity", "density", "gwp"].map((k) => FIELD_BY_KEY.get(k)!);
  const exportAll = () => { const all: MaterialRecord[] = []; let c: string | undefined; do { const p = queryMaterials(data.materials, toQuery(params, MAX_LIMIT, c)); all.push(...p.items); c = p.next_cursor ?? undefined; } while (c); download("materials.csv", recordsToCsv(all), "text/csv"); };
  const activeFilters = FACETS.flatMap((f) => params.getAll(f.key).map((v) => ({ f: f.key, v })));
  const open = openId ? data.byId.get(openId) : undefined;

  return <><PageHead title="Materials">Search, filter and compare open records. Pick up to four to see them side by side.</PageHead>
    <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
      <aside aria-label="Filters"><details className="lg:hidden"><summary className="btn">Filters{activeFilters.length ? ` (${activeFilters.length})` : ""}</summary><div className="mt-3">{filters()}</div></details><div className="hidden lg:block">{filters()}</div></aside>
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-end gap-3"><label className="min-w-52 flex-1 text-sm font-medium">Search<input type="search" className="field mt-1" placeholder="Try “cellulose” or “concrete block”" value={params.get("q") ?? ""} onChange={(e) => edit((p) => { if (e.target.value) p.set("q", e.target.value); else p.delete("q"); })} /></label>
          <label className="text-sm font-medium">Sort by<select className="field mt-1" value={params.get("sort") ?? "name"} onChange={(e) => edit((p) => p.set("sort", e.target.value))}><option value="name">Name</option>{FIELDS.filter((f) => f.key !== "hazard_band").map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
          <label className="text-sm font-medium">Order<select className="field mt-1" value={params.get("order") ?? "asc"} onChange={(e) => edit((p) => p.set("order", e.target.value))}><option value="asc">Low to high</option><option value="desc">High to low</option></select></label><button className="btn" onClick={exportAll} disabled={page.total === 0}>Download CSV</button></div>
        <div className="mb-2 flex flex-wrap items-center gap-2"><p role="status" className="text-sm">{page.total} {page.total === 1 ? "record" : "records"}</p>{activeFilters.map(({ f, v }) => <button key={f + v} className="btn !min-h-7 !py-0" onClick={() => toggle(f, v)} aria-label={`Remove filter ${facetLabel(f, v)}`}>{facetLabel(f, v)} ×</button>)}</div>
        {field?.basis && <p className="mb-2 border-l-4 px-3 py-1.5 text-sm" style={{ background: "var(--warn-bg)", borderColor: "var(--warn-line)" }}><strong>Check</strong> {field.label} uses different bases across records, so this order is not a ranking. Read the basis beside each value.</p>}
        {compareIds.length > 0 && <Compare records={compareIds.map((id) => data.byId.get(id)!)} onRemove={(id) => toggle("compare", id)} onClear={() => edit((p) => p.delete("compare"))} />}
        {page.items.length === 0 ? <div className="sheet"><h2>No records match</h2><p className="my-2">Remove a filter or search for a broader word.</p><button className="btn" onClick={() => setParams({})}>Clear search and filters</button></div> :
          <Scroll label="Material records"><table className="data num min-w-[44rem]"><thead><tr><th>Compare</th><th>Material</th>{columns.map((c) => <th key={c.key}>{c.label} <span className="font-normal text-muted">{c.unit}</span><Help text={c.help} label={c.label} /></th>)}</tr></thead>
            <tbody>{page.items.map((r) => <tr key={r.id}><td><input type="checkbox" className="size-5 accent-petrol" aria-label={`Compare ${r.name}`} checked={compareIds.includes(r.id)} disabled={!compareIds.includes(r.id) && compareIds.length >= 4} onChange={() => toggle("compare", r.id)} /></td><td><button className="link text-left font-medium" onClick={() => edit((p) => p.set("record", r.id))}>{r.name}</button><div className="mb-1 text-xs text-muted">{human(r.category)}, {r.provenance.source_title}</div><ProvenanceTags r={r} /></td>
              {columns.map((c) => { const v = c.get(r); return <td key={c.key} className={v === undefined ? "text-muted" : ""}>{show(v)}{v !== undefined && c.basis && <div className="text-xs text-muted">{c.basis(r)}</div>}</td>; })}</tr>)}</tbody></table></Scroll>}
        <nav aria-label="Pages" className="mt-4 flex items-center gap-2"><button className="btn" disabled={stack.length === 0} onClick={() => setPaging({ key: filterKey, stack: stack.slice(0, -1) })}>Previous</button><span className="text-sm">Page {stack.length + 1} of {Math.max(1, Math.ceil(page.total / 25))}</span><button className="btn" disabled={!page.next_cursor} onClick={() => setPaging({ key: filterKey, stack: [...stack, page.next_cursor!] })}>Next</button></nav>
      </div></div>
    {open && <Drawer key={open.id} title={open.name} onClose={() => edit((p) => p.delete("record"))}><Detail r={open} /></Drawer>}</>;

  function filters() {
    return <div className="space-y-5">{FACETS.map((f) => { const counts = Object.entries(page.facets[f.key]).sort((a, b) => b[1] - a[1]); const all = [...counts, ...params.getAll(f.key).filter((v) => !counts.some(([c]) => c === v)).map((v) => [v, 0] as [string, number])];
      return <fieldset key={f.key}><legend className="mb-1 text-sm font-semibold">{f.label}</legend>{all.length === 0 && <p className="text-sm text-muted">Nothing to filter</p>}{all.map(([v, n]) => <label key={v} className="flex items-start gap-2 py-0.5 text-sm"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-petrol" checked={params.getAll(f.key).includes(v)} onChange={() => toggle(f.key, v)} /><span className="flex-1">{facetLabel(f.key, v)}</span><span className="num text-muted">{n}</span></label>)}{f.key === "hazard" && <p className="mt-1 text-xs text-muted">Only records with health data are counted. No data does not mean safe.</p>}</fieldset>; })}</div>;
  }
}

function Compare({ records, onRemove, onClear }: { records: MaterialRecord[]; onRemove: (id: string) => void; onClear: () => void }) {
  const rows = compareRecords(records);
  const domains = [...new Set(FIELDS.map((f) => f.domain))];
  const perKg = records.map(gwpPerKg);
  return <section className="sheet mb-5" aria-label="Comparison"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2>Side by side</h2><span className="flex gap-2"><button className="btn" onClick={() => download("comparison.csv", recordsToCsv(records), "text/csv")}>Download CSV</button><button className="btn" onClick={onClear}>Clear</button></span></div>
    <Scroll label="Comparison table"><table className="data num"><thead><tr><th>Property</th>{records.map((r) => <th key={r.id} className="min-w-40">{r.name}<div className="mt-1"><ProvenanceTags r={r} /></div><button className="link text-xs font-normal" onClick={() => onRemove(r.id)}>Remove</button></th>)}</tr></thead>
      {domains.map((d) => { const inDomain = rows.filter((x) => x.field.domain === d); return <tbody key={d}><tr><th colSpan={records.length + 1} className="!border-0 pt-4">{DOMAIN_LABELS[d]}</th></tr>
        {inDomain.length === 0 && <tr><td colSpan={records.length + 1} className="text-muted">No data in any of these records</td></tr>}
        {inDomain.map((row) => <tr key={row.field.key}><td>{row.field.label} <span className="text-muted">{row.field.unit}</span><Help text={row.field.help} label={row.field.label} />{!row.comparable && <div className="mt-1 border-l-4 pl-2 text-xs" style={{ borderColor: "var(--bad-line)" }}><strong>Not comparable.</strong> {row.reason}</div>}</td>{row.values.map((v, i) => <td key={i} className={v === undefined ? "text-muted" : ""}>{show(v)}{v !== undefined && row.bases[i] && <div className="text-xs text-muted">{row.bases[i]}</div>}</td>)}</tr>)}
        {d === "lca_carbon" && inDomain.length > 0 && <tr><td>GWP A1–A3 per kg <span className="text-muted">kg CO₂e/kg</span><Help text="Converted only when the record itself holds the density needed." label="GWP per kg" /></td>{perKg.map((x, i) => <td key={i} className={x.ok ? "" : "text-muted"}>{x.ok ? fmt(x.value) : x.reason}</td>)}</tr>}</tbody>; })}
    </table></Scroll></section>;
}

function Detail({ r }: { r: MaterialRecord }) {
  const p = r.provenance, tags = disclosureTags(r), rows = compareRecords([r]);
  return <div className="space-y-6"><ProvenanceTags r={r} />
    <table className="data num"><tbody>{rows.map((x) => <tr key={x.field.key}><td>{x.field.label}<Help text={x.field.help} label={x.field.label} /></td><td>{show(x.values[0])} {x.field.unit}{x.bases[0] && <div className="text-xs text-muted">{x.bases[0]}</div>}</td></tr>)}</tbody></table>
    {r.lca_carbon && <p className="text-sm"><strong>Carbon data:</strong> {human(r.lca_carbon.data_kind)}, {r.lca_carbon.geography ?? "geography not stated"}, {r.lca_carbon.reference_year ?? "year not stated"}. This is not a product EPD.{r.lca_carbon.description && <span className="mt-1 block text-muted">Source text: {r.lca_carbon.description}</span>}</p>}
    {r.health_ieq && <div className="text-sm"><h3>Hazard screening</h3><p>{r.health_ieq.occupational_hazard_flag ? "The source flags an occupational hazard." : "The source lists no occupational hazard flag."}</p>{r.health_ieq.hazard_fractions && <ul className="mt-1 list-disc pl-5">{Object.entries(r.health_ieq.hazard_fractions).map(([k, v]) => <li key={k}>{human(k)}: {fmt(v)}</li>)}</ul>}</div>}
    {tags.length > 0 && <div><h3>Gaps and flags</h3><ul className="mt-1 list-disc pl-5 text-sm">{tags.map((t) => <li key={t}>{human(t)}</li>)}</ul></div>}
    <div className="text-sm"><h3>Where it came from</h3><p className="mt-1">{p.source_title}. {p.record_locator}. Read on {p.retrieved_on}.</p><p className="mt-1">{LICENSES[r.license.status]!.help} Licence: {r.license.spdx ?? "missing"}. Credit: {r.license.attribution}.</p>{p.notes?.map((n) => <p key={n} className="mt-1 text-muted">{n}</p>)}{p.source_url && <a className="link" href={p.source_url} target="_blank" rel="noreferrer">Open the source file</a>}</div>
    <div className="flex flex-wrap gap-2"><CopyButton text={toBibtex(r)} label="Copy BibTeX" /><button className="btn" onClick={() => download(`${r.id}.json`, JSON.stringify(r, null, 2), "application/json")}>Download JSON</button></div></div>;
}
