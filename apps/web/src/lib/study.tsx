import { assemblyCircularity, heatingDegreeHours, materialCircularity, screeningLca, steadyAssembly, transientAssembly, type Layer, type LcaResult, type Notice, type SteadyResult, type TransientResult } from "@oma/models";
import type { MaterialRecord } from "@oma/schemas";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useData, type AtlasData } from "./data.tsx";
import { defaultStudy, newUid, type Study, type StudyLayer } from "./presets.ts";

const KEY = "oma-study-v1";
const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const optNum = (v: unknown, lo: number, hi: number) => v === null || num(v, lo, hi);

/** Accepts only a complete, in-range study whose records exist. Used for both saved and opened files. */
export function parseStudy(raw: unknown, data: AtlasData): Study | null {
  const s = raw as Study | null;
  if (typeof s !== "object" || s === null || !Array.isArray(s.layers) || s.layers.length < 1 || s.layers.length > 12) return null;
  const known = (id: unknown) => id === null || (typeof id === "string" && data.byId.has(id));
  const layersOk = s.layers.every((l) => l && l.thermalId !== null && known(l.thermalId) && known(l.lcaId) && known(l.moistureId) && num(l.thickness_mm, 0.1, 2000) && num(l.life_years, 1, 500) && optNum(l.recycled, 0, 1) && optNum(l.recovered, 0, 1) && optNum(l.price_m3, 0, 1e7));
  const ok = layersOk && data.climates.some((c) => c.id === s.climateId) && num(s.month, 0, 11) && num(s.t_in, -20, 50) && num(s.rh_in, 0, 1) && num(s.swing, 0, 40) && num(s.days, 1, 365) && num(s.initial_rh, 0.01, 1) && num(s.study_years, 1, 500) && optNum(s.grid_factor, 0, 10) && num(s.efficiency, 0.1, 10);
  if (!ok) return null;
  const base = defaultStudy();
  return { ...base, ...Object.fromEntries(Object.keys(base).map((k) => [k, s[k as keyof Study] ?? base[k as keyof Study]])), layers: s.layers.map((l) => ({ uid: newUid(), thermalId: l.thermalId, lcaId: l.lcaId, moistureId: l.moistureId, thickness_mm: l.thickness_mm, life_years: l.life_years, recycled: l.recycled, recovered: l.recovered, price_m3: l.price_m3 })) } as Study;
}

interface StudyCtx { study: Study; update: (patch: Partial<Study>) => void; updateLayer: (uid: string, patch: Partial<StudyLayer>) => void; replace: (s: Study) => void }
const Ctx = createContext<StudyCtx | null>(null);
export function useStudy(): StudyCtx { const c = useContext(Ctx); if (!c) throw new Error("No study"); return c; }

export function StudyProvider({ children }: { children: ReactNode }) {
  const data = useData();
  const [study, setStudy] = useState<Study>(() => { try { return parseStudy(JSON.parse(localStorage.getItem(KEY) ?? "null"), data) ?? defaultStudy(); } catch { return defaultStudy(); } });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(study)); } catch { /* private mode: the study lasts for this visit only */ } }, [study]);
  const value = useMemo<StudyCtx>(() => ({
    study, replace: setStudy, update: (p) => setStudy((s) => ({ ...s, ...p })),
    updateLayer: (uid, p) => setStudy((s) => ({ ...s, layers: s.layers.map((l) => (l.uid === uid ? { ...l, ...p } : l)) })),
  }), [study]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function toLayer(l: StudyLayer, data: AtlasData): Layer {
  const r = data.byId.get(l.thermalId)!, h = r.hygrothermal_voc ?? {}, wet = (l.moistureId ? data.byId.get(l.moistureId)?.hygrothermal_voc : undefined) ?? h;
  return {
    name: r.name, thickness_m: l.thickness_mm / 1000, conductivity_w_mk: h.thermal_conductivity_w_mk, resistance_m2k_w: h.thermal_resistance_m2k_w,
    density_kg_m3: h.density_kg_m3, specific_heat_j_kgk: h.specific_heat_j_kgk, vapour_resistance_factor: wet.vapour_resistance_factor, isotherm: wet.moisture_isotherm, isAir: r.category === "air_layer",
  };
}
export const climateOf = (s: Study, data: AtlasData) => data.climates.find((c) => c.id === s.climateId)!;
const stamp = (layers: Layer[]) => layers.map((l, i) => ({ ...l, name: layers.filter((x) => x.name === l.name).length > 1 ? `${l.name} (layer ${i + 1})` : l.name }));

export interface Evaluation { steady?: SteadyResult; lca: LcaResult; mci?: number; cost?: number; mass_kg_m2?: number; notices: Notice[]; error?: string; records: MaterialRecord[]; hdh: number }
export function evaluate(s: Study, data: AtlasData): Evaluation {
  const climate = climateOf(s, data), layers = stamp(s.layers.map((l) => toLayer(l, data)));
  const assumptions: Notice[] = [];
  s.layers.forEach((l, i) => {
    const r = data.byId.get(l.thermalId)!;
    if (l.moistureId) assumptions.push({ severity: "warning", code: `moisture_${i}`, message: `${layers[i]!.name} uses moisture data borrowed from “${data.byId.get(l.moistureId)!.name}”. That is your assumption.` });
    if (r.hygrothermal_voc?.thermal_conductivity_w_mk === undefined) assumptions.push({ severity: "info", code: `fixed_r_${i}`, message: `${layers[i]!.name} has a fixed resistance, so changing its thickness does not change heat flow.` });
  });
  if (s.layers.some((l) => l.lcaId && l.lcaId !== l.thermalId)) assumptions.push({ severity: "info", code: "paired_records", message: "Carbon and thermal values come from different products that you or the starter scenario paired. Density comes from the thermal record." });
  if (s.grid_factor !== null) assumptions.push({ severity: "warning", code: "old_grid_factor", message: `Operational carbon uses the 1999 eGRID factor for ${s.grid_label || "your region"}, held constant for the whole study. Most grids are cleaner now, so expect it to overstate.` });
  let steady: SteadyResult | undefined, error: string | undefined;
  try { steady = steadyAssembly({ layers, t_in_c: s.t_in, rh_in: s.rh_in, t_out_c: climate.monthly_temperature_c[s.month]!, rh_out: climate.monthly_relative_humidity[s.month]! }); } catch (e) { error = (e as Error).message; }
  if (steady?.condensation_interfaces.length) assumptions.push({ severity: "warning", code: "condensation", message: `Condensation is possible at: ${steady.condensation_interfaces.join(", ")}. This steady-state check uses the monthly mean. Run “Moisture over time” to see whether it builds up.` });
  const hdh = heatingDegreeHours(climate.monthly_temperature_c, s.t_in);
  const lca = screeningLca(s.layers.map((l, i) => ({ name: layers[i]!.name, thickness_m: l.thickness_mm / 1000, density_kg_m3: layers[i]!.density_kg_m3, service_life_years: l.life_years, lca: l.lcaId ? data.byId.get(l.lcaId)?.lca_carbon : undefined })), s.study_years,
    s.grid_factor !== null && steady ? { u_value: steady.u_value, heating_degree_hours_kkh: hdh, system_efficiency: s.efficiency, grid_kgco2e_per_kwh: s.grid_factor } : undefined);
  const masses = layers.map((l) => (l.density_kg_m3 === undefined ? undefined : l.density_kg_m3 * l.thickness_m));
  const massKnown = masses.every((m) => m !== undefined);
  const mci = massKnown && s.layers.every((l) => l.recycled !== null && l.recovered !== null)
    ? assemblyCircularity(s.layers.map((l, i) => ({ mass_kg: masses[i]!, mci: materialCircularity({ recycled_content: l.recycled!, reused_content: 0, collected_for_recycling: l.recovered!, collected_for_reuse: 0, recycling_efficiency: 0.75, utility: 1 }).mci }))) : undefined;
  const cost = s.layers.every((l) => l.price_m3 !== null) ? s.layers.reduce((a, l) => a + (l.price_m3! * l.thickness_mm) / 1000, 0) : undefined;
  const ids = s.layers.flatMap((l) => [l.thermalId, l.lcaId, l.moistureId]).filter((x): x is string => x !== null);
  return { steady, error, lca, mci, cost, hdh, mass_kg_m2: massKnown ? masses.reduce<number>((a, m) => a + m!, 0) : undefined, notices: [...(steady?.notices ?? []), ...assumptions, ...lca.notices], records: ids.map((id) => data.byId.get(id)!) };
}
export function runTransient(s: Study, data: AtlasData): TransientResult {
  const c = climateOf(s, data);
  return transientAssembly({ layers: stamp(s.layers.map((l) => toLayer(l, data))), t_in_c: s.t_in, rh_in: s.rh_in, t_out_c: c.monthly_temperature_c[s.month]!, rh_out: c.monthly_relative_humidity[s.month]!, t_out_amplitude_k: s.swing, days: s.days, initial_rh: s.initial_rh });
}
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
