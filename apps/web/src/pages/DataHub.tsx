import { toBibtex } from "@oma/models";
import type { FacetIndex, ManifestPart, ShardEntry, ShardManifest } from "@oma/schemas";
import { useEffect, useMemo, useState } from "react";
import { getJson, useData } from "../lib/data.tsx";
import { fmt, human, LICENSES, TIERS } from "../lib/format.ts";
import { CopyButton, Field, PageHead, Scroll } from "../ui/kit.tsx";
import { RecordSelect } from "../ui/study-parts.tsx";

export default function DataHub() {
  const { materials, byId } = useData();
  const [citeId, setCiteId] = useState(materials[0]!.id);
  const sources = useMemo(() => [...Map.groupBy(materials, (r) => r.provenance.source_id)].map(([id, rs]) => ({ id, rs, first: rs[0]! })).sort((a, b) => b.rs.length - a.rs.length), [materials]);
  const cite = toBibtex(byId.get(citeId)!);
  return <><PageHead title="Data and licences">Where every record comes from, what you may do with it, and how to add more.</PageHead><div className="space-y-12">
    <section><h2>How far to trust a record</h2><dl className="mt-3">{Object.entries(TIERS).map(([k, t]) => <div key={k} className="grid gap-x-6 border-t border-line py-3 sm:grid-cols-[13rem_1fr_7rem]"><dt className="font-semibold">{t.label}</dt><dd>{t.help}</dd><dd className="num text-muted">{materials.filter((r) => r.provenance.tier === k).length} records</dd></div>)}</dl></section>
    <section><h2>Licences</h2><p className="mt-2 max-w-3xl">The software is Apache-2.0. Data keeps the licence of its source. Right now every record has status “upstream unconfirmed”: the repository we copied from has a licence, but that copy does not state the original publisher's terms. Confirm with the publisher before commercial reuse.</p><dl className="mt-3">{Object.entries(LICENSES).map(([k, t]) => <div key={k} className="grid gap-x-6 border-t border-line py-3 sm:grid-cols-[13rem_1fr_7rem]"><dt className="font-semibold">{t.label}</dt><dd>{t.help}</dd><dd className="num text-muted">{materials.filter((r) => r.license.status === k).length} records</dd></div>)}</dl></section>
    <section><h2 className="mb-2">Sources</h2><Scroll label="Sources"><table className="data num"><thead><tr><th>Source</th><th>Records</th><th>Licence of the copy</th><th>Version</th><th>Read on</th></tr></thead><tbody>{sources.map(({ id, rs, first }) => <tr key={id}><td>{first.provenance.source_url ? <a className="link" href={first.provenance.source_url} target="_blank" rel="noreferrer">{first.provenance.source_title}</a> : first.provenance.source_title}</td><td>{rs.length}</td><td>{first.license.spdx ?? "Missing"}</td><td>{first.provenance.source_version ?? "Not stated"}</td><td>{first.provenance.retrieved_on}</td></tr>)}</tbody></table></Scroll></section>
    <section><h2>Cite a record</h2><div className="mt-3 max-w-xl"><RecordSelect label="Record" records={materials} value={citeId} onChange={(id) => id && setCiteId(id)} /></div><pre className="sheet my-3 overflow-x-auto text-xs whitespace-pre-wrap">{cite}</pre><CopyButton text={cite} label="Copy BibTeX" /></section>
    <Shards /><Contribute /></div></>;
}

interface Row { id: string; name: string; category: string; tier: string; license_status: string; record_json?: string }
function Shards() {
  const [datasets, setDatasets] = useState<string[]>([]), [dataset, setDataset] = useState(""), [manifest, setManifest] = useState<ShardManifest | null>(null), [facets, setFacets] = useState<FacetIndex | null>(null);
  const [category, setCategory] = useState(""), [pos, setPos] = useState({ shard: 0, row: 0 }), [shards, setShards] = useState<ShardEntry[]>([]), [rows, setRows] = useState<Row[] | null>(null), [status, setStatus] = useState("");
  const PAGE = 20, base = `/shards/${dataset}`, fail = (e: unknown) => setStatus(`${(e as Error).message} Choose the dataset again to retry.`);
  useEffect(() => { let live = true; getJson<{ datasets: string[] }>("/shards/index.json").then((x) => { if (live) setDatasets(x.datasets); }, () => { if (live) setStatus("The bulk dataset list did not load. Reload the page to try again."); }); return () => { live = false; }; }, []);
  const openDataset = async (d: string) => { setDataset(d); setRows(null); setShards([]); setCategory(""); setManifest(null); setFacets(null); setStatus(""); if (!d) return; try { const m = await getJson<ShardManifest>(`/shards/${d}/manifest.json`); setManifest(m); setFacets(await getJson<FacetIndex>(`/shards/${d}/${m.facets_path}`)); } catch (e) { fail(e); } };
  const openCategory = async (c: string) => {
    setCategory(c); setRows(null); if (!c || !manifest || !facets) return;
    try {
      const wanted = facets.dimensions.category?.[c]?.parts ?? [];
      const parts = await Promise.all(wanted.slice(0, 20).map((p) => getJson<ManifestPart>(`${base}/${manifest.parts[p]!.path}`)));
      const list = parts.flatMap((p) => p.shards).filter((s) => s.partition.category === c); setShards(list); await read(list, { shard: 0, row: 0 });
    } catch (e) { fail(e); }
  };
  const read = async (list: ShardEntry[], at: { shard: number; row: number }) => {
    const s = list[at.shard]; if (!s) return; setStatus("Reading rows…");
    try {
      const [{ asyncBufferFromUrl, parquetReadObjects }, { compressors }] = await Promise.all([import("hyparquet"), import("hyparquet-compressors")]);
      const file = await asyncBufferFromUrl({ url: `${base}/${s.path}`, byteLength: s.bytes });
      const got = await parquetReadObjects({ file, compressors, columns: ["id", "name", "category", "tier", "license_status"], rowStart: at.row, rowEnd: Math.min(s.rows, at.row + PAGE) });
      setRows(got as unknown as Row[]); setPos(at); setStatus("");
    } catch (e) { fail(e); }
  };
  const here = shards[pos.shard], next = here && pos.row + PAGE < here.rows ? { shard: pos.shard, row: pos.row + PAGE } : pos.shard + 1 < shards.length ? { shard: pos.shard + 1, row: 0 } : null;
  return <section><h2>Bulk datasets</h2><p className="mt-2 max-w-3xl">Large datasets are split into Parquet files. Your browser reads the index first, then only the rows it needs, so size does not slow the page.</p>
    <div className="mt-3 grid max-w-2xl gap-4 sm:grid-cols-2"><Field label="Dataset">{(id) => <select id={id} className="field" value={dataset} onChange={(e) => void openDataset(e.target.value)}><option value="">Choose a dataset</option>{datasets.map((d) => <option key={d}>{d}</option>)}</select>}</Field>{facets?.dimensions.category && <Field label="Category">{(id) => <select id={id} className="field" value={category} onChange={(e) => void openCategory(e.target.value)}><option value="">Choose a category</option>{Object.entries(facets.dimensions.category!).sort().map(([c, f]) => <option key={c} value={c}>{human(c)} ({f.rows.toLocaleString("en-US")})</option>)}</select>}</Field>}</div>
    <p role="status" className="mt-2 text-sm">{status}</p>{manifest && <p className="text-sm text-muted">{manifest.title}: {manifest.total_rows.toLocaleString("en-US")} rows in {manifest.shard_count} files, {fmt(manifest.total_bytes / 1e6)} MB. {TIERS[manifest.tier]?.label}. Licence: {manifest.license.spdx ?? "missing"}, {LICENSES[manifest.license.status]?.label.toLowerCase()}.</p>}
    {rows && here && <><Scroll label="Rows from the bulk dataset"><table className="data mt-3"><thead><tr><th>Name</th><th>Identifier</th><th>Provenance</th><th>Licence</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{r.name}</td><td className="break-all">{r.id}</td><td>{TIERS[r.tier]?.label ?? r.tier}</td><td>{LICENSES[r.license_status]?.label ?? r.license_status}</td></tr>)}</tbody></table></Scroll><div className="mt-3 flex items-center gap-3"><button className="btn" disabled={pos.shard === 0 && pos.row === 0} onClick={() => void read(shards, { shard: 0, row: 0 })}>First rows</button><button className="btn" disabled={!next} onClick={() => next && void read(shards, next)}>Next rows</button><span className="text-sm text-muted">File {pos.shard + 1} of {shards.length}, row {pos.row + 1}</span></div></>}</section>;
}

const Code = ({ children }: { children: string }) => <div className="my-2 flex items-start gap-2"><pre className="sheet flex-1 overflow-x-auto !p-3 text-xs">{children}</pre><CopyButton text={children} label="Copy" /></div>;
function Contribute() {
  return <section><h2>Add to the atlas</h2><div className="mt-3 grid gap-10 lg:grid-cols-2"><div className="min-w-0"><h3>Contribute a dataset</h3><ol className="mt-2 list-decimal space-y-2 pl-5"><li>Check that its licence allows redistribution. Save the licence text and a link to it.</li><li>Export the table to Parquet and write a small mapping file that links its columns to ours. The data guide in the repository has a template.</li><li>Convert values to the unit in each column's name, such as W/(m·K) or kg/m³, before you import. The importer copies numbers as they are, so say in the pull request how you converted them.</li><li>Run the import, then the check:<Code>python -m pipelines.ingest --out out parquet --source table.parquet --mapping mapping.json</Code><Code>python -m pipelines.shards.verify out/your-dataset</Code></li><li>Open a pull request with the mapping, the licence and the check output. Leave unknown fields out. Never fill a gap with a guess.</li></ol></div>
    <div className="min-w-0"><h3>Contribute a connector</h3><ol className="mt-2 list-decimal space-y-2 pl-5"><li>Read the service's terms, rate limit and data licence.</li><li>Copy a connector in <code>pipelines/ingest/connectors</code>. It must yield one page at a time and return a cursor, so an interrupted run can resume.</li><li>Set the provenance tier and licence on every record. Papers found through a search service are literature records, not measurements.</li><li>Test against saved sample pages, not the live service:<Code>python -m pytest pipelines/tests -q</Code></li><li>Try a small run:<Code>{'python -m pipelines.ingest --out out --max-rows 200 openalex --query "hygrothermal building material" --dataset-id openalex-sample'}</Code></li></ol></div></div></section>;
}
