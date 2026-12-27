import { steadyAssembly, DOMAIN_LABELS, domainsOf } from "@oma/models";
import { EXTENSIONS } from "@oma/schemas";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useData } from "../lib/data.tsx";
import { fmt } from "../lib/format.ts";
import { defaultStudy, PRESETS } from "../lib/presets.ts";
import { toLayer } from "../lib/study.tsx";
import { ROLES } from "../lib/roles.ts";
import { Bars } from "../ui/charts.tsx";
import { sectionLayers } from "../ui/study-parts.tsx";
import { Section } from "../ui/Section.tsx";

export default function Home() {
  const data = useData();
  const [tOut, setTOut] = useState(-8), [preset, setPreset] = useState(PRESETS[0]!.id);
  const study = useMemo(() => defaultStudy(preset), [preset]);
  const steady = useMemo(() => steadyAssembly({ layers: study.layers.map((l) => toLayer(l, data)), t_in_c: 20, rh_in: 0.4, t_out_c: tOut, rh_out: 0.8 }), [study, tOut, data]);
  const coverage = EXTENSIONS.map((k) => ({ name: DOMAIN_LABELS[k], value: data.materials.filter((r) => domainsOf(r).includes(k)).length })).sort((a, b) => b.value - a.value);
  return <>
    <title>Open Materials Atlas</title>
    <div className="mb-6 max-w-3xl"><h1>See what a wall is made of, what it costs the climate, and where each number came from</h1>
      <p className="mt-3 text-base text-muted">{data.materials.length} open material records, wall simulators and trade-off tools. Every value shows its source and licence, and gaps stay visible.</p>
      <div className="mt-5 flex flex-wrap gap-2"><Link className="btn-main" to="/simulate">Build a wall</Link><Link className="btn" to="/explore">Browse materials</Link></div></div>
    <section aria-label="Live wall section" className="sheet !p-0"><div className="p-2 sm:p-4"><Section layers={sectionLayers(study, data)} steady={steady} t_out={tOut} t_in={20} height={320} /></div>
      <div className="grid items-end gap-4 border-t border-line p-4 sm:grid-cols-[1fr_1fr_auto]"><label className="text-sm font-medium">Wall<select className="field mt-1" value={preset} onChange={(e) => setPreset(e.target.value)}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="text-sm font-medium">Outdoor temperature: <span className="num">{tOut} °C</span><input type="range" min={-25} max={15} value={tOut} onChange={(e) => setTOut(Number(e.target.value))} className="mt-2 block w-full accent-petrol" /></label>
        <p className="num text-sm" aria-live="polite"><strong>{fmt(Math.abs(steady.heat_flux_w_m2))} W</strong> lost through each m²<br />{steady.vapour_checked ? (steady.condensation_interfaces.length ? "Condensation risk inside the wall" : "No condensation expected") : "Condensation not checked: data missing"}</p></div></section>
    <p className="mt-2 text-xs text-muted">Starter scenario at 20 °C and 40% humidity indoors, 80% outdoors. Steady-state, one-dimensional.</p>
    <div className="mt-12 grid gap-10 lg:grid-cols-2"><section><h2>Start with your work</h2><ul className="mt-3">{ROLES.map((r) => <li key={r.slug} className="border-t border-line py-3"><Link to={`/for/${r.slug}`} className="link text-lg font-semibold">{r.name}</Link><p className="text-muted">{r.summary}</p></li>)}</ul></section>
      <section><Bars title="What the atlas holds, and what it lacks" caption="Records with data in each domain. We found no openly reusable source for prices or VOC coefficients, so those stay empty until you enter your own." unit="records" data={coverage} /><Link className="link text-sm" to="/data-sources">How records get in</Link></section></div>
  </>;
}
