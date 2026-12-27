import { materialCircularity, tradeOff, type Candidate, type Objective } from "@oma/models";
import { useMemo, useState } from "react";
import { useData } from "../lib/data.tsx";
import { fmt } from "../lib/format.ts";
import { INSULATION_OPTIONS } from "../lib/presets.ts";
import { evaluate, useStudy } from "../lib/study.tsx";
import { ParetoChart } from "../ui/charts.tsx";
import { Field, Notices, NumberField, PageHead, Scroll } from "../ui/kit.tsx";
import { CarbonSensitivity, ClimateInputs, ExportBar } from "../ui/study-parts.tsx";

type Key = "gwp" | "r" | "cost" | "mci";
const OBJ: Record<Key, { label: string; unit: string; direction: "min" | "max"; scope: string }> = {
  gwp: { label: "Embodied carbon", unit: "kg CO₂e/m²", direction: "min", scope: "whole wall" }, r: { label: "Thermal resistance", unit: "m²·K/W", direction: "max", scope: "whole wall" },
  cost: { label: "Material cost", unit: "per m²", direction: "min", scope: "swapped layer" }, mci: { label: "Circularity", unit: "0 to 1", direction: "max", scope: "swapped layer" },
};
const KEYS = Object.keys(OBJ) as Key[], THICK = [50, 100, 150, 200, 250, 300];
const axisLabel = (k: Key, currency: string) => `${OBJ[k].label} (${k === "cost" ? `${currency}/m²` : OBJ[k].unit})`;

export default function TradeOffs() {
  const { study, updateLayer } = useStudy(), data = useData();
  const insulating = study.layers.find((l) => data.byId.get(l.thermalId)!.category === "insulation") ?? study.layers[0]!;
  const [chosen, setChosen] = useState<string | null>(null);
  const target = study.layers.find((l) => l.uid === chosen) ?? insulating;
  const [weights, setWeights] = useState<Record<Key, number>>({ gwp: 3, r: 3, cost: 0, mci: 0 });
  const [user, setUser] = useState<Record<string, { price: number | null; recycled: number | null; recovered: number | null }>>({});
  const [maxRh, setMaxRh] = useState<number | null>(null), [minR, setMinR] = useState<number | null>(null);
  const [x, setX] = useState<Key>("gwp"), [y, setY] = useState<Key>("r");
  const inputs = (id: string) => user[id] ?? { price: null, recycled: null, recovered: null };

  const { candidates, failed, info } = useMemo(() => {
    const candidates: Candidate<Key>[] = [], failed: { label: string; why: string }[] = [], info = new Map<string, { thermalId: string; lcaId: string; mm: number }>();
    for (const o of INSULATION_OPTIONS) for (const mm of THICK) {
      const label = `${o.name}, ${mm} mm`, id = `${o.id}-${mm}`, u = user[o.id];
      const ev = evaluate({ ...study, layers: study.layers.map((l) => (l.uid === target.uid ? { ...l, thermalId: o.thermalId, lcaId: o.lcaId, moistureId: null, thickness_mm: mm } : l)) }, data);
      if (!ev.steady) { failed.push({ label, why: ev.error ?? "Not solvable" }); continue; }
      if (minR !== null && ev.steady.r_total < minR) { failed.push({ label, why: `Resistance ${fmt(ev.steady.r_total)} is below your minimum` }); continue; }
      if (maxRh !== null) {
        if (!ev.steady.vapour_checked) { failed.push({ label, why: "Humidity cannot be checked: vapour data is missing" }); continue; }
        const peak = Math.max(...ev.steady.interfaces.map((p) => p.rh ?? 0));
        if (peak > maxRh) { failed.push({ label, why: `Humidity between layers reaches ${fmt(Math.min(peak, 1) * 100)}%` }); continue; }
      }
      info.set(id, { thermalId: o.thermalId, lcaId: o.lcaId, mm });
      candidates.push({ id, label, values: { r: ev.steady.r_total, ...(ev.lca.complete ? { gwp: ev.lca.totals.embodied } : {}), ...(u?.price != null ? { cost: (u.price * mm) / 1000 } : {}),
        ...(u?.recycled != null && u.recovered != null ? { mci: materialCircularity({ recycled_content: u.recycled, reused_content: 0, collected_for_recycling: u.recovered, collected_for_reuse: 0, recycling_efficiency: 0.75, utility: 1 }).mci } : {}) } });
    }
    return { candidates, failed, info };
  }, [study, data, target.uid, user, maxRh, minR]);
  const objectives: Objective<Key>[] = KEYS.map((k) => ({ key: k, ...OBJ[k], weight: weights[k] }));
  const active = objectives.some((o) => o.weight > 0), result = active ? tradeOff(candidates, objectives) : null;
  const plotted = (result?.ranked ?? []).filter((c) => c.values[x] !== undefined && c.values[y] !== undefined);
  const rows = result ? [["rank", "option", "score", "on_pareto_front", ...KEYS.map((k) => axisLabel(k, study.currency))], ...result.ranked.map((c, i) => [i + 1, c.label, c.score, c.pareto ? "yes" : "no", ...KEYS.map((k) => c.values[k])]), [], ["excluded", "reason"], ...result.excluded.map((e) => [e.label, `missing ${e.missing.join(", ")}`]), ...failed.map((f) => [f.label, f.why])] : undefined;

  return <><PageHead title="Trade-offs">Swap one layer of your wall for each insulation option at six thicknesses, then weigh carbon, resistance, cost and circularity.</PageHead>
    <div className="space-y-6"><ClimateInputs />
      <section className="sheet"><h2>What matters to you</h2><p className="mb-3 text-sm text-muted">Weight 0 leaves an objective out. Cost and circularity cover the swapped layer only and need your inputs below.</p><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{KEYS.map((k) => <Field key={k} label={`${OBJ[k].label}: ${weights[k]}`}>{(id) => <input id={id} type="range" min={0} max={5} value={weights[k]} className="w-full accent-petrol" onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })} />}</Field>)}</div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3"><Field label="Layer to swap">{(id) => <select id={id} className="field" value={target.uid} onChange={(e) => setChosen(e.target.value)}>{study.layers.map((l, i) => <option key={l.uid} value={l.uid}>{i + 1}. {data.byId.get(l.thermalId)!.name}</option>)}</select>}</Field><NumberField label="Lowest total R allowed" unit="m²·K/W" nullable value={minR} min={0} max={50} onChange={setMinR} /><NumberField label="Highest humidity allowed between layers" unit="0 to 1" nullable help="Steady-state check for the chosen month. Options without vapour data are left out when this is set." value={maxRh} min={0} max={1} step={0.05} onChange={setMaxRh} /></div></section>
      <details className="sheet"><summary className="cursor-pointer font-semibold">Your prices and circularity shares ({study.currency})</summary><p className="my-2 text-sm text-muted">The atlas holds no prices or recovery rates for these products. Blank means unknown.</p><div className="space-y-4">{INSULATION_OPTIONS.map((o) => <fieldset key={o.id} className="grid items-end gap-3 sm:grid-cols-4"><legend className="sr-only">{o.name}</legend><strong className="self-center">{o.name}</strong>{([["price", "Price", `${study.currency}/m³`, 1e7], ["recycled", "Recycled share", "0 to 1", 1], ["recovered", "Recovered share", "0 to 1", 1]] as const).map(([k, l, u, max]) => <NumberField key={k} label={l} unit={u} nullable value={inputs(o.id)[k]} min={0} max={max} onChange={(v) => setUser({ ...user, [o.id]: { ...inputs(o.id), [k]: v } })} />)}</fieldset>)}</div></details>
      {!result ? <p role="status">Give at least one objective a weight above zero.</p> : <>
        <div className="grid gap-3 sm:grid-cols-2">{([["Horizontal axis", x, setX], ["Vertical axis", y, setY]] as const).map(([l, v, s]) => <Field key={l} label={l}>{(id) => <select id={id} className="field" value={v} onChange={(e) => s(e.target.value as Key)}>{KEYS.map((k) => <option key={k} value={k}>{axisLabel(k, study.currency)}, {OBJ[k].scope}</option>)}</select>}</Field>)}</div>
        <div className="sheet">{plotted.length ? <ParetoChart title={`${OBJ[y].label} against ${OBJ[x].label.toLowerCase()}`} caption="Blue diamonds: no other option is at least as good on every weighted objective and better on one." points={plotted.map((c) => ({ x: c.values[x]!, y: c.values[y]!, label: c.label, pareto: c.pareto }))} xLabel={axisLabel(x, study.currency)} yLabel={axisLabel(y, study.currency)} /> : <p>No option has data for both axes. Enter the missing values above, link carbon records for every layer in the wall simulator, or choose other axes.</p>}</div>
        <Notices items={[{ severity: "warning", code: "legacy", message: "The PIR and XPS thermal records describe older CFC and HCFC blown products, while their carbon records describe current Swedish products. Treat those options with care." }, { severity: "info", code: "score", message: "Scores rescale each objective from worst to best among the options shown. Adding or removing options changes them." }]} />
        <section><h2 className="mb-2">Ranked options</h2><Scroll label="Ranked options"><table className="data num"><thead><tr><th>Rank</th><th>Option</th><th>Score</th><th>Pareto front</th>{KEYS.map((k) => <th key={k}>{axisLabel(k, study.currency)}</th>)}<th><span className="sr-only">Action</span></th></tr></thead><tbody>{result.ranked.slice(0, 12).map((c, i) => <tr key={c.id}><td>{i + 1}</td><td>{c.label}</td><td>{fmt(c.score, 2)}</td><td>{c.pareto ? "Yes" : "No"}</td>{KEYS.map((k) => <td key={k}>{fmt(c.values[k])}</td>)}<td><button className="link" onClick={() => { const n = info.get(c.id)!; updateLayer(target.uid, { thermalId: n.thermalId, lcaId: n.lcaId, thickness_mm: n.mm, moistureId: null }); }}>Use in my wall</button></td></tr>)}</tbody></table></Scroll>
          {result.excluded.length + failed.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer font-medium">{result.excluded.length + failed.length} options left out</summary><ul className="mt-2 list-disc pl-5">{result.excluded.map((e) => <li key={e.id}>{e.label}: no value for {e.missing.join(", ").toLowerCase()}</li>)}{failed.map((f) => <li key={f.label}>{f.label}: {f.why}</li>)}</ul></details>}</section>
        <ExportBar title="Trade-off study" rows={rows} results={{ weights, limits: { max_interface_rh: maxRh, min_r: minR }, user_inputs: user, ranked: result.ranked, excluded: result.excluded, failed }} /></>}
      <section className="sheet"><CarbonSensitivity /></section></div></>;
}
