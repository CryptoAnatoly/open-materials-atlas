import { conductivitySurrogate, materialCircularity, predictConductivity, vocEmission, type TransientResult } from "@oma/models";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useData } from "../lib/data.tsx";
import { fmt } from "../lib/format.ts";
import type { Study } from "../lib/presets.ts";
import { evaluate, runTransient, useStudy } from "../lib/study.tsx";
import { Lines } from "../ui/charts.tsx";
import { Notices, NumberField, PageHead, Stat } from "../ui/kit.tsx";
import { CarbonBreakdown, ClimateInputs, ExportBar, LayerBuilder, StudySection } from "../ui/study-parts.tsx";

const TOOLS = [["wall", "Wall assembly"], ["moisture", "Moisture over time"], ["voc", "VOC emission"], ["circularity", "Circularity"], ["conductivity", "Conductivity estimate"]] as const;
export default function Simulate() {
  const [params, setParams] = useSearchParams();
  const tool = TOOLS.find(([k]) => k === params.get("tool"))?.[0] ?? "wall";
  return <><PageHead title="Simulators">Screening models with stated limits. When an input leaves the range a model was built for, the result says so.</PageHead>
    <nav aria-label="Simulators" className="no-print mb-6 flex flex-wrap gap-2">{TOOLS.map(([k, label]) => <button key={k} aria-current={k === tool ? "page" : undefined} className={k === tool ? "btn-main" : "btn"} onClick={() => setParams({ tool: k })}>{label}</button>)}</nav>
    {tool === "wall" ? <Wall /> : tool === "moisture" ? <Moisture /> : tool === "voc" ? <Voc /> : tool === "circularity" ? <Circularity /> : <Conductivity />}</>;
}

function Wall() {
  const { study } = useStudy(), data = useData();
  const ev = useMemo(() => evaluate(study, data), [study, data]), s = ev.steady;
  const failed = ev.lca.layers.filter((l) => !l.ok).length;
  return <div className="space-y-6"><ClimateInputs /><StudySection ev={ev} />
    <dl className="grid grid-cols-2 gap-5 md:grid-cols-4"><Stat label="U-value" value={fmt(s?.u_value)} unit="W/(m²·K)" help="Heat lost per m² per kelvin. 1 divided by the total resistance." /><Stat label="Total resistance R" value={fmt(s?.r_total)} unit="m²·K/W" help="All layers plus ISO 6946 surface resistances of 0.13 and 0.04." />
      <Stat label={failed ? `Embodied carbon, ${failed} of ${ev.lca.layers.length} layers missing` : "Embodied carbon, A to C"} value={failed === ev.lca.layers.length ? "No data" : fmt(ev.lca.totals.embodied)} unit="kg CO₂e/m²" help="Declared modules only, including replacements. Undeclared stages are not counted as zero-impact; see the table." /><Stat label="Operational carbon" value={ev.lca.totals.b6 === undefined ? "Not included" : fmt(ev.lca.totals.b6)} unit={ev.lca.totals.b6 === undefined ? undefined : "kg CO₂e/m²"} help="Heating losses through this wall over the study period, at a constant 1999 grid factor. Choose a region to turn it on." />
      <Stat label="Heat stored near the room" value={fmt(s?.effective_inner_capacity_kj_m2k)} unit="kJ/(m²·K)" help="Heat capacity of the inner 100 mm, stopping at insulation." /><Stat label="Mass" value={fmt(ev.mass_kg_m2)} unit="kg/m²" /><Stat label="Material circularity" value={fmt(ev.mci)} unit="0 to 1" help="Needs recycled and recovered shares for every layer." /><Stat label="Material cost" value={fmt(ev.cost)} unit={`${study.currency}/m²`} help="Needs your price for every layer. Labour is not included." /></dl>
    {ev.error && <p role="alert">{ev.error}</p>}<Notices items={ev.notices} /><ExportBar title="Wall assembly study" /><LayerBuilder /><section className="sheet"><CarbonBreakdown ev={ev} years={study.study_years} /></section></div>;
}

function Moisture() {
  const { study, update } = useStudy(), data = useData();
  const [run, setRun] = useState<{ study: Study; result?: TransientResult; error?: string } | null>(null);
  const ev = useMemo(() => evaluate(study, data), [study, data]);
  const r = run?.result, series = r?.series.map((p) => ({ day: p.hour / 24, ...p, max_rh: (p.max_rh ?? 0) * 100 })) as unknown as Record<string, number>[] | undefined;
  const start = () => { try { setRun({ study, result: runTransient(study, data) }); } catch (e) { setRun({ study, error: (e as Error).message }); } };
  return <div className="space-y-6"><p className="max-w-3xl text-muted">Coupled heat and vapour flow through your wall, repeating the chosen month with a daily temperature swing. Rain, sun, air leakage and liquid transport are not modelled.</p><ClimateInputs full={false} />
    <div className="grid gap-3 sm:grid-cols-3"><NumberField label="Daily outdoor swing" unit="± K" value={study.swing} min={0} max={40} onChange={(v) => v !== null && update({ swing: v })} /><NumberField label="Duration" unit="days" value={study.days} min={1} max={365} onChange={(v) => v !== null && update({ days: v })} /><NumberField label="Starting humidity in the layers" unit="0 to 1" value={study.initial_rh} min={0.01} max={1} step={0.05} onChange={(v) => v !== null && update({ initial_rh: v })} /></div>
    <StudySection ev={ev} /><div className="flex flex-wrap items-center gap-3"><button className="btn-main" onClick={start}>Run simulation</button>{run && run.study !== study && <span role="status">Inputs changed since this run. Run it again to update the result.</span>}</div>
    {run?.error && <p role="alert">{run.error}</p>}
    {r && series && <><Notices items={r.notices} /><dl className="grid grid-cols-2 gap-5 md:grid-cols-4"><Stat label="Peak humidity in the wall" value={r.peak_rh ? fmt(r.peak_rh.value * 100) : "No data"} unit={r.peak_rh ? `%, ${r.peak_rh.layer}` : ""} /><Stat label="Time above 80% humidity" value={fmt(r.hours_above_80_rh)} unit="hours" help="A common mould screening threshold. Actual risk also depends on temperature and surface." /><Stat label="Moisture balance error" value={r.moisture_balance_error === undefined ? "No data" : r.moisture_balance_error.toExponential(1)} help="Solver check. Should be close to zero." /></dl>
      <div className="grid gap-6 lg:grid-cols-2">{r.mode === "coupled" && <><div className="sheet"><Lines title="Highest humidity anywhere in the wall" data={series} x="day" xLabel="Day" yLabel="Relative humidity (%)" series={[{ key: "max_rh", label: "Highest humidity (%)", color: "var(--s1)" }]} reference={{ y: 80, label: "80% mould screening level" }} /></div><div className="sheet"><Lines title="Moisture stored in the wall" data={series} x="day" xLabel="Day" yLabel="kg/m²" series={[{ key: "moisture_kg_m2", label: "Stored moisture (kg/m²)", color: "var(--s1)" }]} /></div></>}
        <div className="sheet"><Lines title="Heat flow into the wall from the room" data={series} x="day" xLabel="Day" yLabel="W/m²" series={[{ key: "q_in_w_m2", label: "Heat flow (W/m²)", color: "var(--s1)" }]} /></div><div className="sheet"><Lines title="Final temperature across the wall" caption="From outside (0 mm) to inside." data={r.profile.map((p) => ({ x_mm: p.x_mm, t_c: p.t_c }))} x="x_mm" xLabel="Depth (mm)" yLabel="°C" series={[{ key: "t_c", label: "Temperature (°C)", color: "var(--s2)" }]} /></div></div>
      <ExportBar title="Moisture study" results={run.study === study ? r : undefined} /></>}</div>;
}

function Voc() {
  const [v, setV] = useState({ thickness_m: 0.018, area_m2: 30, room_volume_m3: 30, air_changes_per_h: 0.5, diffusivity_m2_s: 1e-11, partition_coefficient: 3000, initial_concentration_ug_m3: 5e6, hours: 672 });
  const [limit, setLimit] = useState<number | null>(null);
  const r = useMemo(() => vocEmission(v), [v]);
  const set = (k: keyof typeof v) => (x: number | null) => { if (x !== null) setV((s) => ({ ...s, [k]: x })); };
  const under = limit === null ? undefined : r.peak_ug_m3 <= limit ? 0 : r.series.find((p) => p.hour > r.peak_hour && p.air_ug_m3 <= limit)?.hour;
  return <div className="space-y-6"><Notices items={[{ severity: "warning", code: "example", message: "These starting inputs are round example numbers. They describe no real product. The atlas holds no VOC coefficients, so enter values from your own test report." }, ...r.notices]} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><NumberField label="Slab thickness" unit="m" value={v.thickness_m} min={0.0005} max={1} onChange={set("thickness_m")} /><NumberField label="Exposed area" unit="m²" value={v.area_m2} min={0.01} max={10000} onChange={set("area_m2")} /><NumberField label="Room volume" unit="m³" value={v.room_volume_m3} min={0.1} max={100000} onChange={set("room_volume_m3")} /><NumberField label="Air changes" unit="per hour" value={v.air_changes_per_h} min={0} max={50} onChange={set("air_changes_per_h")} />
      <NumberField label="Diffusivity D" unit="m²/s" help="How fast the compound moves through the solid." value={v.diffusivity_m2_s} min={1e-16} max={1e-6} onChange={set("diffusivity_m2_s")} /><NumberField label="Partition coefficient K" help="Concentration in the solid surface divided by that in air, at equilibrium." value={v.partition_coefficient} min={0.1} max={1e8} onChange={set("partition_coefficient")} /><NumberField label="Starting concentration" unit="µg/m³ solid" value={v.initial_concentration_ug_m3} min={1} max={1e12} onChange={set("initial_concentration_ug_m3")} /><NumberField label="Duration" unit="hours" value={v.hours} min={1} max={87600} onChange={set("hours")} />
      <NumberField label="Your limit in air" unit="µg/m³" nullable help="Set the limit from the standard you work to." value={limit} min={0} max={1e9} onChange={setLimit} /></div>
    <dl className="grid grid-cols-2 gap-5 md:grid-cols-4"><Stat label="Peak in air" value={fmt(r.peak_ug_m3)} unit={`µg/m³ at ${fmt(r.peak_hour)} h`} /><Stat label="At the end" value={fmt(r.final_ug_m3)} unit="µg/m³" /><Stat label="Emitted so far" value={fmt(r.emitted_fraction * 100)} unit="%" />{limit !== null && <Stat label="Falls below your limit" value={under === undefined ? "Not within this duration" : under === 0 ? "Never exceeded" : `After ${fmt(under)} h`} />}</dl>
    <div className="sheet"><Lines title="Concentration in room air" data={r.series as unknown as Record<string, number>[]} x="hour" xLabel="Hours" yLabel="µg/m³" series={[{ key: "air_ug_m3", label: "Concentration (µg/m³)", color: "var(--s1)" }]} reference={limit === null ? undefined : { y: limit, label: "Your limit" }} /></div>
    <p className="max-w-3xl text-sm text-muted">Diffusion from one face of a uniform slab into a well-mixed room that starts clean. Surfaces do not absorb the compound.</p></div>;
}

function Circularity() {
  const [c, setC] = useState({ recycled_content: 0.3, reused_content: 0, collected_for_recycling: 0.5, collected_for_reuse: 0, recycling_efficiency: 0.75, utility: 1 });
  const set = (k: keyof typeof c) => (x: number | null) => { if (x !== null) setC((s) => ({ ...s, [k]: x })); };
  let r: ReturnType<typeof materialCircularity> | undefined, error = "";
  try { r = materialCircularity(c); } catch (e) { error = (e as Error).message; }
  return <div className="space-y-6"><p className="max-w-3xl text-muted">Material Circularity Indicator, using the Ellen MacArthur Foundation and Granta method. 1 is fully circular; a linear product with average life scores 0.1. The starting inputs are examples.</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><NumberField label="Recycled content" unit="0 to 1" value={c.recycled_content} min={0} max={1} step={0.05} onChange={set("recycled_content")} /><NumberField label="Reused content" unit="0 to 1" value={c.reused_content} min={0} max={1} step={0.05} onChange={set("reused_content")} /><NumberField label="Collected for recycling" unit="0 to 1" value={c.collected_for_recycling} min={0} max={1} step={0.05} onChange={set("collected_for_recycling")} /><NumberField label="Collected for reuse" unit="0 to 1" value={c.collected_for_reuse} min={0} max={1} step={0.05} onChange={set("collected_for_reuse")} /><NumberField label="Recycling efficiency" unit="0 to 1" value={c.recycling_efficiency} min={0.01} max={1} step={0.05} onChange={set("recycling_efficiency")} /><NumberField label="Life compared with average" unit="ratio" help="2 means it lasts twice as long as the industry average." value={c.utility} min={0.1} max={20} step={0.1} onChange={set("utility")} /></div>
    {error ? <p role="alert">{error}</p> : <dl className="grid grid-cols-2 gap-5 md:grid-cols-4"><Stat label="Circularity indicator" value={fmt(r?.mci)} unit="0 to 1" /><Stat label="Linear flow index" value={fmt(r?.linear_flow_index)} help="Share of material flowing in a straight line from virgin source to waste." /><Stat label="Virgin input" value={fmt((r?.virgin_fraction ?? 0) * 100)} unit="%" /><Stat label="Unrecoverable waste" value={fmt((r?.unrecoverable_fraction ?? 0) * 100)} unit="%" /></dl>}</div>;
}

function Conductivity() {
  const [rho, setRho] = useState(500), [cp, setCp] = useState(1200);
  const r = predictConductivity(rho, cp), m = conductivitySurrogate;
  const curve = useMemo(() => { const [lo, hi] = m.domain.density_kg_m3 as [number, number]; return Array.from({ length: 50 }, (_, i) => { const d = lo * (hi / lo) ** (i / 49), p = predictConductivity(d, cp); return { d, k: p.value, low: p.low, high: p.high }; }); }, [cp, m]);
  return <div className="space-y-6"><p className="max-w-3xl text-muted">Estimates dry thermal conductivity when only density and specific heat are known. Trained on open records in this atlas. It is a rough guide: use a measured value whenever you have one. Not valid for metals.</p>
    <div className="grid gap-3 sm:grid-cols-2"><NumberField label="Density" unit="kg/m³" value={rho} min={1} max={25000} onChange={(v) => v !== null && setRho(v)} /><NumberField label="Specific heat" unit="J/(kg·K)" value={cp} min={100} max={5000} onChange={(v) => v !== null && setCp(v)} /></div><Notices items={r.notices} />
    <dl className="grid grid-cols-2 gap-5 md:grid-cols-4"><Stat label={r.in_domain ? "Estimate" : "Extrapolated estimate, do not rely on it"} value={fmt(r.value)} unit="W/(m·K)" /><Stat label={`${Math.round(r.coverage * 100)}% prediction band`} value={`${fmt(r.low, 2)} to ${fmt(r.high, 2)}`} unit="W/(m·K)" /><Stat label="Model disagreement" value={fmt(r.ensemble_spread_pct, 2)} unit="%" help="Spread between the bootstrap models." /></dl>
    <div className="sheet"><Lines title="Estimate against density" caption={`At ${fmt(cp, 4)} J/(kg·K). The band is wide because density alone explains only part of conductivity.`} data={curve} x="d" xLabel="Density (kg/m³)" yLabel="W/(m·K)" series={[{ key: "k", label: "Estimate", color: "var(--s1)" }, { key: "low", label: "Lower 90% limit", color: "var(--context)" }, { key: "high", label: "Upper 90% limit", color: "var(--s2)" }]} /></div></div>;
}
