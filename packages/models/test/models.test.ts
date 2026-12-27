import { readFileSync } from "node:fs";
import type { LcaCarbon, MaterialRecord } from "@oma/schemas";
import { describe, expect, it } from "vitest";
import * as m from "../src/index.ts";

const seed: MaterialRecord[] = JSON.parse(readFileSync(new URL("../../../apps/web/public/data/materials.json", import.meta.url), "utf8"));
const rec = (id: string) => { const r = seed.find((x) => x.id === id); if (!r) throw new Error(id); return r; };
const layer = (id: string, thickness_m: number): m.Layer => {
  const r = rec(id), h = r.hygrothermal_voc!;
  return { name: r.name, thickness_m, conductivity_w_mk: h.thermal_conductivity_w_mk, density_kg_m3: h.density_kg_m3, specific_heat_j_kgk: h.specific_heat_j_kgk, vapour_resistance_factor: h.vapour_resistance_factor, isotherm: h.moisture_isotherm };
};
const wall = () => [layer("eplus-hamt-spruce", 0.02), layer("eplus-hamt-cellulose-insulation", 0.2), layer("eplus-hamt-plasterboard", 0.0125)];
const climate = { t_in_c: 20, rh_in: 0.5, t_out_c: 0, rh_out: 0.8 };

describe("units", () => {
  it("converts to and from SI", () => {
    expect(m.convert(32, "degF", "degC")).toBeCloseTo(0, 9);
    expect(m.convert(-40, "degC", "degF")).toBeCloseTo(-40, 9);
    expect(m.convert(1, "Btu/(h.ft2.F)", "W/(m2.K)")).toBeCloseTo(5.678263, 5);
    expect(m.convert(1, "h.ft2.F/Btu", "m2.K/W") * m.convert(1, "Btu/(h.ft2.F)", "W/(m2.K)")).toBeCloseTo(1, 8);
    expect(m.convert(12, "in", "ft")).toBeCloseTo(1, 12);
    expect(m.convert(4000, "psi", "MPa")).toBeCloseTo(27.579, 3);
    expect(m.convert(1, "kWh", "MJ")).toBeCloseTo(3.6, 12);
  });
  it("refuses unlike quantities", () => expect(() => m.convert(1, "kg", "m")).toThrow(m.IncommensurableUnitsError));
  it("needs a density to convert per-kg data", () => {
    expect(m.declaredUnitsPerSquareMetre("kg", 0.1, 50)).toEqual({ ok: true, value: 5 });
    expect(m.declaredUnitsPerSquareMetre("kg", 0.1).ok).toBe(false);
    expect(m.declaredUnitsPerSquareMetre("MJ", 0.1, 50).ok).toBe(false);
  });
});

describe("steady assembly", () => {
  it("matches a hand calculation", () => {
    const r = m.steadyAssembly({ layers: [{ name: "a", thickness_m: 0.1, conductivity_w_mk: 0.04 }], ...climate });
    expect(r.r_total).toBeCloseTo(2.67, 10);
    expect(r.u_value).toBeCloseTo(1 / 2.67, 10);
    expect(r.interfaces.at(-1)!.t_c).toBeCloseTo(20 - (20 / 2.67) * 0.13, 10);
  });
  it("gives known saturation pressures", () => {
    expect(m.saturationPressure(20)).toBeCloseTo(2337, -1);
    expect(m.saturationPressure(0)).toBeCloseTo(610.5, 6);
  });
  it("flags condensation when the tight layer is on the cold side, not the warm side", () => {
    const foil: m.Layer = { name: "membrane", thickness_m: 0.001, conductivity_w_mk: 0.2, vapour_resistance_factor: 100000 };
    const ins = layer("eplus-hamt-glass-fiber-insulation", 0.15);
    const cold = { ...climate, t_out_c: -10 };
    expect(m.steadyAssembly({ layers: [foil, ins], ...cold }).condensation_interfaces.length).toBeGreaterThan(0);
    expect(m.steadyAssembly({ layers: [ins, foil], ...cold }).condensation_interfaces).toEqual([]);
  });
  it("says when vapour was not checked instead of reporting no condensation", () => {
    const r = m.steadyAssembly({ layers: [layer("eplus-ashrae2005-m01-100mm-brick", 0.1)], ...climate });
    expect(r.vapour_checked).toBe(false);
    expect(r.notices.some((n) => n.code === "vapour_data_missing")).toBe(true);
  });
  it("marks inputs outside the intended range", () => {
    expect(m.isOutOfDomain(m.steadyAssembly({ layers: wall(), ...climate, t_out_c: -60 }).notices)).toBe(true);
    expect(m.isOutOfDomain(m.steadyAssembly({ layers: wall(), ...climate }).notices)).toBe(false);
  });
});

describe("transient heat and moisture", () => {
  const base = { layers: wall(), ...climate, t_out_amplitude_k: 0, days: 20, initial_rh: 0.6 };
  it("conserves water", () => {
    const r = m.transientAssembly({ ...base, t_out_amplitude_k: 5 });
    expect(r.mode).toBe("coupled");
    expect(r.moisture_balance_error).toBeLessThan(1e-5);
    expect(r.notices.some((n) => n.code === "not_converged")).toBe(false);
  });
  it("approaches the steady temperature and vapour solution", () => {
    const mild = { ...base, t_out_c: 12 }; // no condensation, so the linear vapour solution is valid
    const r = m.transientAssembly({ ...mild, days: 700, step_s: 7200 }), s = m.steadyAssembly(mild);
    expect(s.condensation_interfaces).toEqual([]);
    expect(r.series.at(-1)!.q_in_w_m2).toBeCloseTo(s.heat_flux_w_m2, 1);
    // Midpoint of the insulation: vapour pressure lies midway between its two interfaces.
    const ins = r.profile.filter((p) => p.layer === "Cellulose insulation"), mid = ins[Math.floor(ins.length / 2)]!;
    const p = mid.rh! * m.saturationPressure(mid.t_c), expected = (s.interfaces[1]!.p_v_pa! + s.interfaces[2]!.p_v_pa!) / 2;
    expect(Math.abs(p - expected) / expected).toBeLessThan(0.01);
  });
  it("gives the same answer with half the time step", () => {
    const a = m.transientAssembly({ ...base, t_out_amplitude_k: 5 }), b = m.transientAssembly({ ...base, t_out_amplitude_k: 5, step_s: 450 });
    expect(Math.abs(a.peak_rh!.value - b.peak_rh!.value)).toBeLessThan(0.01);
  });
  it("still conserves water when a layer saturates, and flags it", () => {
    const foil: m.Layer = { ...layer("eplus-hamt-plywood", 0.012), name: "tight board", vapour_resistance_factor: 20000 };
    const r = m.transientAssembly({ ...base, layers: [foil, layer("eplus-hamt-glass-fiber-insulation", 0.15)], t_out_c: -15, rh_in: 0.7, days: 60 });
    expect(r.peak_rh!.value).toBeGreaterThan(1);
    expect(r.moisture_balance_error).toBeLessThan(1e-4);
    expect(m.isOutOfDomain(r.notices)).toBe(true);
  });
  it("runs heat only, and says so, when moisture data is missing", () => {
    const r = m.transientAssembly({ ...base, layers: [layer("eplus-ashrae2005-m01-100mm-brick", 0.1)] });
    expect(r.mode).toBe("heat_only");
    expect(r.peak_rh).toBeUndefined();
    expect(r.notices.some((n) => n.code === "heat_only")).toBe(true);
  });
  it("needs a density for per-kg isotherms", () => {
    const iso = rec("eplus-empd-gypsum").hygrothermal_voc!.moisture_isotherm!;
    expect(() => m.moistureContent(iso, 0.5)).toThrow(/density/);
    expect(m.moistureContent(iso, 0.5, 800).w).toBeCloseTo(800 * (0.0068 * 0.5 ** 0.939 + 0.0202 * 0.5 ** 12.2), 10);
  });
});

describe("VOC emission", () => {
  const v: m.VocInput = { thickness_m: 0.016, area_m2: 20, room_volume_m3: 40, air_changes_per_h: 0.5, diffusivity_m2_s: 1e-11, partition_coefficient: 3000, initial_concentration_ug_m3: 1e7, hours: 1000 };
  it("conserves mass", () => expect(m.vocEmission(v).mass_balance_error).toBeLessThan(1e-9));
  it("reaches the closed-room equilibrium", () => {
    const r = m.vocEmission({ ...v, air_changes_per_h: 0, diffusivity_m2_s: 1e-8, hours: 5e5 });
    const load = v.area_m2 / v.room_volume_m3;
    const expected = (v.initial_concentration_ug_m3 * v.thickness_m * load) / (1 + v.partition_coefficient * v.thickness_m * load);
    expect(Math.abs(r.final_ug_m3 / expected - 1)).toBeLessThan(0.001);
  });
  it("matches the early-time diffusion solution", () => {
    // Fast ventilation: emitted per area ~ 2 C0 sqrt(D t / pi)
    const r = m.vocEmission({ ...v, air_changes_per_h: 20, partition_coefficient: 1, hours: 500 });
    const expected = (2 * Math.sqrt((v.diffusivity_m2_s * 500 * 3600) / Math.PI)) / v.thickness_m;
    expect(Math.abs(r.emitted_fraction / expected - 1)).toBeLessThan(0.02);
  });
  it("falls with more ventilation", () => expect(m.vocEmission({ ...v, air_changes_per_h: 2 }).final_ug_m3).toBeLessThan(m.vocEmission(v).final_ug_m3));
});

describe("screening LCA", () => {
  const lca: LcaCarbon = { declared_unit: "kg", data_kind: "epd", geography: "SE", gwp_kgco2e: { a1_a3: 2, a4: 0.5, a5: 0.1, d: -1 } };
  const l: m.LcaLayer = { name: "x", thickness_m: 0.1, density_kg_m3: 100, service_life_years: 25, lca };
  it("rolls up modules and replacements, and keeps D apart", () => {
    const t = m.screeningLca([l], 60).totals;
    expect(t.a1_a3).toBeCloseTo(20); expect(t.b4).toBeCloseTo(2 * 26); expect(t.embodied).toBeCloseTo(78);
    expect(t.d).toBeCloseTo(-30); expect(t.whole_life).toBeCloseTo(78);
  });
  it("does not replace a layer that lasts exactly the study period", () => expect(m.screeningLca([{ ...l, service_life_years: 60 }], 60).totals.b4).toBe(0));
  it("excludes what it cannot convert, and marks the total incomplete", () => {
    const r = m.screeningLca([l, { ...l, name: "no density", density_kg_m3: undefined }, { ...l, name: "unlinked", lca: undefined }], 60);
    expect(r.complete).toBe(false);
    expect(r.layers.filter((x) => !x.ok).map((x) => x.name)).toEqual(["no density", "unlinked"]);
    expect(r.notices.some((n) => n.code === "layers_excluded")).toBe(true);
  });
  it("reports undeclared modules rather than treating them as zero data", () => expect(m.screeningLca([l], 60).layers[0]!.undeclared).toContain("c"));
  it("adds operational carbon", () => {
    const r = m.screeningLca([l], 50, { u_value: 0.2, heating_degree_hours_kkh: 80, system_efficiency: 1, grid_kgco2e_per_kwh: 0.1 });
    expect(r.totals.b6).toBeCloseTo(80);
  });
  it("computes degree hours", () => expect(m.heatingDegreeHours(Array(12).fill(10), 20)).toBeCloseTo(87.6));
});

describe("circularity", () => {
  const linear = { recycled_content: 0, reused_content: 0, collected_for_recycling: 0, collected_for_reuse: 0, recycling_efficiency: 1, utility: 1 };
  it("scores a linear product 0.1 and a closed loop 1", () => {
    expect(m.materialCircularity(linear).mci).toBeCloseTo(0.1, 10);
    expect(m.materialCircularity({ ...linear, reused_content: 1, collected_for_reuse: 1 }).mci).toBeCloseTo(1, 10);
  });
  it("rejects impossible shares", () => expect(() => m.materialCircularity({ ...linear, recycled_content: 0.7, reused_content: 0.7 })).toThrow());
});

describe("trade-offs", () => {
  const obj: m.Objective<"gwp" | "r" | "cost">[] = [
    { key: "gwp", label: "GWP", unit: "", direction: "min", weight: 1 }, { key: "r", label: "R", unit: "", direction: "max", weight: 1 }, { key: "cost", label: "Cost", unit: "", direction: "min", weight: 0 }];
  const c = [{ id: "a", label: "A", values: { gwp: 1, r: 1 } }, { id: "b", label: "B", values: { gwp: 2, r: 3 } }, { id: "c", label: "C", values: { gwp: 3, r: 2 } }];
  it("finds the non-dominated set", () => expect(m.tradeOff(c, obj).ranked.filter((x) => x.pareto).map((x) => x.id).sort()).toEqual(["a", "b"]));
  it("excludes and lists candidates missing a weighted objective", () => {
    const r = m.tradeOff(c, obj.map((o) => ({ ...o, weight: 1 })));
    expect(r.ranked).toHaveLength(0);
    expect(r.excluded[0]!.missing).toEqual(["Cost"]);
  });
  it("ranks inputs by swing", () => {
    const s = m.sensitivity({ a: { label: "a", value: 1 }, b: { label: "b", value: 10 } }, (v) => v.a! + v.b!);
    expect(s.base).toBe(11); expect(s.rows[0]!.key).toBe("b");
  });
});

describe("conductivity surrogate", () => {
  it("covers about nine in ten of its own source records", () => {
    const rows = seed.filter((r) => r.provenance.source_id === "eplus-ashrae2005").map((r) => r.hygrothermal_voc!).filter((h) => h.density_kg_m3 && h.specific_heat_j_kgk && h.thermal_conductivity_w_mk! <= 10);
    const hits = rows.filter((h) => { const p = m.predictConductivity(h.density_kg_m3!, h.specific_heat_j_kgk!); return h.thermal_conductivity_w_mk! >= p.low && h.thermal_conductivity_w_mk! <= p.high; });
    expect(rows.length).toBeGreaterThan(100);
    expect(hits.length / rows.length).toBeGreaterThan(0.88);
  });
  it("warns outside its domain", () => {
    expect(m.predictConductivity(1200, 900).in_domain).toBe(true);
    expect(m.predictConductivity(7800, 500).in_domain).toBe(false);
    const odd = m.predictConductivity(17, 600);
    expect(odd.notices[0]!.code).toBe("unusual_combination");
  });
});

describe("query", () => {
  it("pages through every match once, in both directions, with gaps last", () => {
    for (const q of [{ sort: "conductivity", order: "desc" }, { sort: "name" }, { sort: "gwp", category: ["insulation"] }] as m.Query[]) {
      const ids: string[] = [], values: unknown[] = []; let cursor: string | undefined, total: number;
      do { const p = m.queryMaterials(seed, { ...q, limit: 37, cursor }); total = p.total; ids.push(...p.items.map((r) => r.id)); if (q.sort !== "name") values.push(...p.items.map((r) => m.FIELD_BY_KEY.get(q.sort!)!.get(r))); cursor = p.next_cursor ?? undefined; } while (cursor);
      expect(ids).toHaveLength(total); expect(new Set(ids).size).toBe(total);
      const gap = values.indexOf(undefined);
      if (gap >= 0) expect(values.slice(gap).every((v) => v === undefined)).toBe(true);
    }
  });
  it("combines filters and keeps sibling facet counts", () => {
    const p = m.queryMaterials(seed, { category: ["insulation"], domain: ["lca_carbon"] });
    expect(p.items.every((r) => r.category === "insulation" && r.lca_carbon)).toBe(true);
    expect(p.facets.category.concrete).toBeGreaterThan(0);
  });
  it("rejects bad cursors and sort fields", () => {
    expect(() => m.queryMaterials(seed, { cursor: "%%%" })).toThrow(m.BadQueryError);
    expect(() => m.queryMaterials(seed, { sort: "__proto__" })).toThrow(m.BadQueryError);
    const c = m.queryMaterials(seed, { limit: 1 }).next_cursor!;
    expect(() => m.queryMaterials(seed, { sort: "gwp", cursor: c })).toThrow(/different sort/);
  });
});

describe("comparison and export", () => {
  it("marks differing declared units as not comparable", () => {
    const rows = m.compareRecords([rec("boverket-eps-expanded-polystyrene"), rec("boverket-photovoltaic-cells-mono-si")]);
    const gwp = rows.find((r) => r.field.key === "gwp")!;
    expect(gwp.comparable).toBe(false); expect(gwp.reason).toContain("per m2");
  });
  it("normalises to kg only with the record's own data", () => {
    expect(m.gwpPerKg(rec("boverket-eps-expanded-polystyrene")).ok).toBe(true);
    expect(m.gwpPerKg(rec("boverket-photovoltaic-cells-mono-si")).ok).toBe(false);
  });
  it("escapes CSV and defuses formulas", () => {
    expect(m.csvCell('a,"b"')).toBe('"a,""b"""');
    expect(m.csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(m.csvCell(-3)).toBe("-3");
    const csv = m.recordsToCsv([rec("quartz-drywall-natural-gypsum")]);
    expect(csv.split("\r\n")).toHaveLength(3);
  });
  it("writes a repeatable study manifest and BibTeX", async () => {
    const make = () => m.buildStudyManifest({ title: "t", inputs: { a: 1 }, results: {}, records: [rec("eplus-hamt-spruce"), rec("eplus-hamt-spruce")], app_version: "0", now: new Date(0) });
    const a = await make();
    expect(a).toEqual(await make()); expect(a.sources).toHaveLength(1); expect(a.inputs_sha256).toMatch(/^[0-9a-f]{64}$/);
    const bib = m.toBibtex(rec("boverket-eps-expanded-polystyrene"));
    expect(bib).toMatch(/^@misc\{/); expect(bib).toContain("redistributor\\_only");
  });
});
