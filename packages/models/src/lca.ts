import type { LcaCarbon } from "@oma/schemas";
import type { Notice } from "./applicability.ts";
import { declaredUnitsPerSquareMetre } from "./units.ts";

export interface LcaLayer {
  name: string; thickness_m: number; density_kg_m3?: number; service_life_years: number;
  lca?: LcaCarbon;
}
export interface OperationalInput { u_value: number; heating_degree_hours_kkh: number; system_efficiency: number; grid_kgco2e_per_kwh: number }
export interface LcaLayerResult { name: string; ok: boolean; reason?: string; quantity?: number; declared_unit?: string; a1_a3: number; a4: number; a5: number; b4: number; c: number; d?: number; undeclared: string[] }
export interface LcaResult {
  layers: LcaLayerResult[];
  /** kg CO2e per m2 of assembly over the study period, declared modules only; D is never netted. */
  totals: { a1_a3: number; a4: number; a5: number; b4: number; b6?: number; c: number; d?: number; embodied: number; whole_life: number };
  complete: boolean;
  notices: Notice[];
}

export const MODULES = ["a1_a3", "a4", "a5", "b", "c", "d"] as const;

export function screeningLca(layers: LcaLayer[], studyYears: number, operational?: OperationalInput): LcaResult {
  if (!(studyYears > 0)) throw new Error("The study period must be above zero.");
  const notices: Notice[] = [];
  const out = layers.map((l): LcaLayerResult => {
    const empty = { name: l.name, a1_a3: 0, a4: 0, a5: 0, b4: 0, c: 0, undeclared: [...MODULES] };
    if (!l.lca) return { ...empty, ok: false, reason: "No carbon record is linked to this layer." };
    if (l.lca.gwp_kgco2e.a1_a3 === undefined) return { ...empty, ok: false, reason: "The linked record does not declare A1–A3." };
    const per = declaredUnitsPerSquareMetre(l.lca.declared_unit, l.thickness_m, l.density_kg_m3);
    if (!per.ok) return { ...empty, ok: false, reason: per.reason };
    if (!(l.service_life_years > 0)) return { ...empty, ok: false, reason: "Service life must be above zero." };
    const g = l.lca.gwp_kgco2e, q = per.value, m = (x?: number) => (x ?? 0) * q;
    const replacements = Math.max(0, Math.ceil(studyYears / l.service_life_years - 1e-9) - 1);
    return {
      name: l.name, ok: true, quantity: q, declared_unit: l.lca.declared_unit,
      a1_a3: m(g.a1_a3), a4: m(g.a4), a5: m(g.a5), b4: replacements * (m(g.a1_a3) + m(g.a4) + m(g.a5) + m(g.c)), c: m(g.c),
      ...(g.d === undefined ? {} : { d: m(g.d) * (1 + replacements) }),
      undeclared: MODULES.filter((k) => g[k] === undefined),
    };
  });
  const sum = (k: "a1_a3" | "a4" | "a5" | "b4" | "c") => out.reduce((a, l) => a + l[k], 0);
  const complete = out.every((l) => l.ok);
  const missing = out.filter((l) => !l.ok);
  if (missing.length) notices.push({ severity: "warning", code: "layers_excluded", message: `Totals leave out ${missing.map((l) => l.name).join(", ")}, so they understate the assembly.` });
  const gaps = [...new Set(out.filter((l) => l.ok).flatMap((l) => l.undeclared))].filter((k) => k !== "b");
  if (gaps.length) notices.push({ severity: "info", code: "modules_undeclared", message: `Not declared by at least one record, and not counted: ${gaps.map((g) => g.replace("_", "–").toUpperCase()).join(", ")}.` });
  const regions = [...new Set(layers.flatMap((l) => (l.lca ? [l.lca.geography] : [])))];
  if (regions.length > 1) notices.push({ severity: "warning", code: "mixed_geography", message: `Carbon records come from different regions (${regions.join(", ")}). Methods and energy mixes differ.` });
  const b6 = operational && (operational.u_value * operational.heating_degree_hours_kkh * studyYears * operational.grid_kgco2e_per_kwh) / operational.system_efficiency;
  if (b6 !== undefined) notices.push({ severity: "info", code: "b6_scope", message: "B6 covers steady heat loss through this assembly only, at today's emission factor for every year." });
  const embodied = sum("a1_a3") + sum("a4") + sum("a5") + sum("b4") + sum("c");
  const withD = out.filter((l) => l.d !== undefined);
  return {
    layers: out, complete, notices,
    totals: { a1_a3: sum("a1_a3"), a4: sum("a4"), a5: sum("a5"), b4: sum("b4"), c: sum("c"), embodied, whole_life: embodied + (b6 ?? 0),
      ...(b6 === undefined ? {} : { b6 }), ...(withD.length ? { d: withD.reduce((a, l) => a + l.d!, 0) } : {}) },
  };
}

/** Heating degree hours [K kh] from monthly mean temperatures. */
export function heatingDegreeHours(monthly_c: number[], indoor_c: number): number {
  const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return monthly_c.reduce((a, t, i) => a + Math.max(0, indoor_c - t) * days[i]! * 24, 0) / 1000;
}
