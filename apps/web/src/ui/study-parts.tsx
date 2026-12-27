import { sensitivity, toCsv } from "@oma/models";
import type { MaterialRecord } from "@oma/schemas";
import { memo, useMemo, useRef, useState } from "react";
import { useData, type AtlasData } from "../lib/data.tsx";
import { download, fmt, human } from "../lib/format.ts";
import { buildStudyExport } from "../lib/export.ts";
import { defaultStudy, INSULATION_OPTIONS, layersOf, newUid, PRESETS, type Study } from "../lib/presets.ts";
import { climateOf, evaluate, MONTHS, parseStudy, useStudy, type Evaluation } from "../lib/study.tsx";
import { StackedBars, Tornado } from "./charts.tsx";
import { Field, NumberField, Scroll } from "./kit.tsx";
import { Section, type SectionLayer } from "./Section.tsx";

export const sectionLayers = (s: Study, data: AtlasData): SectionLayer[] => s.layers.map((l) => { const r = data.byId.get(l.thermalId)!; return { name: r.name, category: r.category, thickness_mm: l.thickness_mm }; });

export function StudySection({ ev }: { ev: Evaluation }) {
  const data = useData(), { study } = useStudy();
  const layers = sectionLayers(study, data);
  return <div className="sheet !p-0"><div className="p-2 sm:p-4"><Section layers={layers} steady={ev.steady} t_out={climateOf(study, data).monthly_temperature_c[study.month]!} t_in={study.t_in} /></div>
    <p className="border-t border-line px-4 py-2 text-sm text-muted">Outside to inside: {layers.map((l) => `${l.name} ${fmt(l.thickness_mm)} mm`).join(", ")}. The orange line is temperature; blue dots mark condensation risk. Very thin layers are drawn wider than scale.</p></div>;
}

const Options = memo(function Options({ records }: { records: MaterialRecord[] }) {
  const groups = Map.groupBy(records, (r) => r.category);
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([c, rs]) => <optgroup key={c} label={human(c)}>{rs.toSorted((a, b) => a.name.localeCompare(b.name)).map((r) => <option key={r.id} value={r.id}>{r.name} ({r.provenance.source_id})</option>)}</optgroup>);
});
export function RecordSelect({ label, help, records, value, none, onChange }: { label: string; help?: string; records: MaterialRecord[]; value: string | null; none?: string; onChange: (id: string | null) => void }) {
  return <Field label={label} help={help}>{(id) => <select id={id} className="field" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>{none !== undefined && <option value="">{none}</option>}<Options records={records} /></select>}</Field>;
}
export function useRecordGroups() {
  const { materials } = useData();
  return useMemo(() => ({
    thermal: materials.filter((r) => r.hygrothermal_voc && (r.hygrothermal_voc.thermal_conductivity_w_mk ?? r.hygrothermal_voc.thermal_resistance_m2k_w) !== undefined),
    carbon: materials.filter((r) => r.lca_carbon?.gwp_kgco2e.a1_a3 !== undefined),
    moist: materials.filter((r) => r.hygrothermal_voc?.vapour_resistance_factor !== undefined && r.hygrothermal_voc.moisture_isotherm),
  }), [materials]);
}

export function LayerBuilder() {
  const { study, update, updateLayer } = useStudy(), g = useRecordGroups(), data = useData();
  const move = (i: number, d: number) => { const a = [...study.layers]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x!); update({ layers: a }); };
  const add = () => update({ layers: [...study.layers, { uid: newUid(), thermalId: INSULATION_OPTIONS[0]!.thermalId, lcaId: INSULATION_OPTIONS[0]!.lcaId, moistureId: null, thickness_mm: 50, life_years: 60, recycled: null, recovered: null, price_m3: null }] });
  return <section aria-label="Layer stack"><div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2>Layers, outside to inside</h2><p className="text-sm text-muted">Blank recycled share, recovery and price stay blank in the results. Nothing is assumed to be zero.</p></div><button className="btn" onClick={add} disabled={study.layers.length >= 12}>Add layer</button></div>
    <ol className="space-y-3">{study.layers.map((l, i) => { const r = data.byId.get(l.thermalId)!; return <li key={l.uid} className="sheet !p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><strong>{i + 1}. {r.name}</strong><span className="flex gap-1">
        <button className="btn" aria-label={`Move ${r.name} outward`} disabled={i === 0} onClick={() => move(i, -1)}>Move out</button><button className="btn" aria-label={`Move ${r.name} inward`} disabled={i === study.layers.length - 1} onClick={() => move(i, 1)}>Move in</button><button className="btn" aria-label={`Remove ${r.name}`} disabled={study.layers.length === 1} onClick={() => update({ layers: study.layers.filter((x) => x.uid !== l.uid) })}>Remove</button></span></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="lg:col-span-2"><RecordSelect label="Thermal record" records={g.thermal} value={l.thermalId} onChange={(id) => id && updateLayer(l.uid, { thermalId: id })} /></div>
        <div className="lg:col-span-2"><RecordSelect label="Carbon record" help="Linking a carbon record to a thermal record is your assumption that they describe a similar product." records={g.carbon} none="Not linked" value={l.lcaId} onChange={(id) => updateLayer(l.uid, { lcaId: id })} /></div>
        <NumberField label="Thickness" unit="mm" value={l.thickness_mm} min={0.1} max={2000} onChange={(v) => v !== null && updateLayer(l.uid, { thickness_mm: v })} />
        <NumberField label="Service life" unit="years" help="Replaced each time this many years pass within the study period." value={l.life_years} min={1} max={500} onChange={(v) => v !== null && updateLayer(l.uid, { life_years: v })} />
        <NumberField label="Recycled share" unit="0 to 1" nullable value={l.recycled} min={0} max={1} step={0.05} onChange={(v) => updateLayer(l.uid, { recycled: v })} />
        <NumberField label="Recovered at end of life" unit="0 to 1" nullable help="Share collected for recycling. Recycling efficiency is assumed to be 75%." value={l.recovered} min={0} max={1} step={0.05} onChange={(v) => updateLayer(l.uid, { recovered: v })} />
        <NumberField label="Price" unit={`${study.currency}/m³`} nullable help="Your own quote. The atlas holds no prices." value={l.price_m3} min={0} max={1e7} onChange={(v) => updateLayer(l.uid, { price_m3: v })} />
        <div className="sm:col-span-1 lg:col-span-3"><RecordSelect label="Borrow moisture data from" help="Only for layers whose own record has no vapour or sorption data." records={g.moist} none={r.hygrothermal_voc?.vapour_resistance_factor !== undefined ? "Uses its own data" : "Not borrowed, so moisture is not checked"} value={l.moistureId} onChange={(id) => updateLayer(l.uid, { moistureId: id })} /></div>
      </div></li>; })}</ol></section>;
}

export function PresetSelect() {
  const { study, update } = useStudy();
  const preset = PRESETS.find((p) => p.id === study.presetId);
  return <div><Field label="Start from" help="Starter scenarios are editable assumptions. They are not tested or certified assemblies.">{(id) => <select id={id} className="field" value={study.presetId} onChange={(e) => update({ presetId: e.target.value, layers: layersOf(e.target.value) })}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field><p className="mt-1 text-xs text-muted">Starter scenario. {preset?.note} Choosing one replaces your layers.</p></div>;
}
export function ClimateInputs({ full = true }: { full?: boolean }) {
  const { study, update } = useStudy(), { climates, electricity } = useData();
  const set = (k: keyof Study) => (v: number | null) => { if (v !== null) update({ [k]: v }); };
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><PresetSelect />
    <Field label="Climate" help="Typical-year (TMY3) monthly means for US stations, from files shipped with EnergyPlus.">{(id) => <select id={id} className="field" value={study.climateId} onChange={(e) => update({ climateId: e.target.value })}>{climates.map((c) => <option key={c.id} value={c.id}>{c.name}{c.ashrae_zone ? `, zone ${c.ashrae_zone}` : ", zone not stated"}</option>)}</select>}</Field>
    <Field label="Month">{(id) => <select id={id} className="field" value={study.month} onChange={(e) => update({ month: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}</select>}</Field>
    <NumberField label="Indoor temperature" unit="°C" value={study.t_in} min={-20} max={50} onChange={set("t_in")} />
    <NumberField label="Indoor relative humidity" unit="0 to 1" value={study.rh_in} min={0} max={1} step={0.05} onChange={set("rh_in")} />
    {full && <><NumberField label="Study period" unit="years" value={study.study_years} min={1} max={500} onChange={set("study_years")} />
      <Field label="Heating electricity" help="Off by default. The only grid factors we could source openly are for 1999, so they overstate most of today's grids.">{(id) => <select id={id} className="field" value={study.grid_label} onChange={(e) => { const f = electricity.find((x) => x.region === e.target.value); update({ grid_label: f?.region ?? "", grid_factor: f?.co2_kg_per_kwh ?? null }); }}><option value="">Leave out operational carbon</option>{electricity.map((x) => <option key={x.region} value={x.region}>{x.region} ({x.reference_year})</option>)}</select>}</Field>
      <NumberField label="Heating efficiency" unit="1 = resistance" help="Heat delivered per unit of electricity. A heat pump might average 3." value={study.efficiency} min={0.1} max={10} step={0.1} onChange={set("efficiency")} /></>}
  </div>;
}

export function CarbonBreakdown({ ev, years }: { ev: Evaluation; years: number }) {
  const ok = ev.lca.layers.filter((l) => l.ok);
  return <div className="space-y-4">{ok.length > 0 && <StackedBars title="Embodied carbon by layer" caption={`kg CO₂e per m² of wall over ${years} years, declared modules only.`} unit="kg CO₂e/m²"
    data={ok.map((l) => ({ name: l.name, a13: l.a1_a3, a4: l.a4, a5: l.a5, b4: l.b4, ...(ok.some((x) => x.c > 0) ? { c: l.c } : {}) }))}
    series={[{ key: "a13", label: "A1–A3 product", color: "var(--s1)" }, { key: "a4", label: "A4 transport", color: "var(--s2)" }, { key: "a5", label: "A5 site waste", color: "var(--s3)" }, { key: "b4", label: "B4 replacement", color: "var(--s4)" }, ...(ok.some((l) => l.c > 0) ? [{ key: "c", label: "C end of life", color: "var(--s5)" }] : [])]} />}
    <Scroll label="Module coverage"><table className="data num"><thead><tr><th>Layer</th><th>Quantity per m²</th><th>A to C total</th><th>D, reported apart</th><th>Not declared by the source</th></tr></thead><tbody>{ev.lca.layers.map((l) => <tr key={l.name}><td>{l.name}</td><td>{l.ok ? `${fmt(l.quantity)} ${l.declared_unit}` : "No data"}</td><td>{l.ok ? `${fmt(l.a1_a3 + l.a4 + l.a5 + l.b4 + l.c)} kg CO₂e` : l.reason}</td><td>{l.d === undefined ? "Not declared" : `${fmt(l.d)} kg CO₂e`}</td><td>{l.undeclared.length ? l.undeclared.map((m) => m.toUpperCase().replace("_", "–")).join(", ") : "None"}</td></tr>)}</tbody></table></Scroll></div>;
}

/** One-at-a-time ±20% on every carbon factor plus the time assumptions. */
export function CarbonSensitivity() {
  const { study } = useStudy(), data = useData();
  const result = useMemo(() => {
    const base = evaluate(study, data).lca; if (!base.complete) return null;
    const inputs: Record<string, { label: string; value: number }> = { period: { label: "Study period", value: 1 }, life: { label: "All service lives", value: 1 } };
    base.layers.forEach((l, i) => { inputs[`f${i}`] = { label: l.name, value: 1 }; });
    return sensitivity(inputs, (v) => evaluate({ ...study, study_years: study.study_years * v.period!, layers: study.layers.map((l) => ({ ...l, life_years: l.life_years * v.life! })) }, data).lca.layers.reduce((a, l, i) => a + (l.a1_a3 + l.a4 + l.a5 + l.b4 + l.c) * v[`f${i}`]!, 0));
  }, [study, data]);
  if (!result) return <p className="text-muted">Link a usable carbon record to every layer to see the sensitivity check.</p>;
  return <Tornado title="What moves the carbon result" caption="Embodied carbon when one input changes by 20% and the rest stay fixed. Layer rows change that layer's carbon factor." base={result.base} unit="kg CO₂e/m²" rows={result.rows} />;
}

export function ExportBar({ title, results, rows }: { title: string; results?: unknown; rows?: (string | number | undefined)[][] }) {
  const { study, replace } = useStudy(), data = useData(), file = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const open = async (f: File) => {
    try { const raw = JSON.parse(await f.text()) as { inputs?: unknown }; const s = parseStudy(raw.inputs ?? raw, data); if (s) { replace(s); setMessage(`Opened ${f.name}.`); } else setMessage("That file is not a study this version can open. A value is missing, out of range, or uses a record we do not hold."); }
    catch { setMessage("That file is not valid JSON."); }
  };
  const csv = () => {
    const ev = evaluate(study, data);
    download("wall-study.csv", toCsv(rows ?? [["layer", "thickness_mm", "thermal_record", "carbon_record", "a1_a3_kgco2e_m2", "a4", "a5", "b4", "c", "d_reported_apart", "note"],
      ...study.layers.map((l, i) => { const c = ev.lca.layers[i]!; return [i + 1, l.thickness_mm, l.thermalId, l.lcaId ?? "", ...(c.ok ? [c.a1_a3, c.a4, c.a5, c.b4, c.c, c.d] : [undefined, undefined, undefined, undefined, undefined, undefined]), c.reason]; }),
      [], ["u_value_w_m2k", ev.steady?.u_value], ["embodied_kgco2e_m2", ev.lca.complete ? ev.lca.totals.embodied : undefined, ev.lca.complete ? "" : "incomplete"], ["material_circularity", ev.mci], [`cost_${study.currency}_m2`, ev.cost]]), "text/csv");
  };
  return <div className="no-print flex flex-wrap items-center gap-2"><button className="btn" onClick={csv}>Download CSV</button><button className="btn" onClick={() => void buildStudyExport(title, study, data, results).then((m) => download("wall-study-manifest.json", JSON.stringify(m, null, 2), "application/json"))}>Download study manifest</button>
    <button className="btn" onClick={() => file.current?.click()}>Open a study</button><input ref={file} type="file" accept="application/json,.json" className="hidden" aria-label="Study file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ""; }} /><button className="btn" onClick={() => { replace(defaultStudy()); setMessage("Study reset."); }}>Reset study</button><span role="status" className="text-sm">{message}</span></div>;
}
