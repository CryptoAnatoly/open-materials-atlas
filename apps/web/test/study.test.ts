import type { MaterialRecord } from "@oma/schemas";
import { describe, expect, it } from "vitest";
import climates from "../public/data/climates.json" with { type: "json" };
import materials from "../public/data/materials.json" with { type: "json" };
import type { AtlasData, Climate } from "../src/lib/data.tsx";
import { buildStudyExport } from "../src/lib/export.ts";
import { defaultStudy, INSULATION_OPTIONS, PRESETS } from "../src/lib/presets.ts";
import { evaluate, parseStudy } from "../src/lib/study.tsx";

const list = materials as unknown as MaterialRecord[];
const data: AtlasData = { materials: list, byId: new Map(list.map((m) => [m.id, m])), climates: climates as Climate[], electricity: [] };

describe("studies", () => {
  it.each(PRESETS.map((p) => p.id))("solves preset %s with real records", (id) => {
    const e = evaluate(defaultStudy(id), data);
    expect(e.error).toBeUndefined();
    expect(e.steady!.u_value).toBeGreaterThan(0.05);
    expect(e.lca.complete).toBe(true);
  });
  it("points every trade-off option at records we hold", () => {
    for (const o of INSULATION_OPTIONS) { expect(data.byId.get(o.thermalId)?.hygrothermal_voc).toBeDefined(); expect(data.byId.get(o.lcaId)?.lca_carbon).toBeDefined(); }
  });
  it("keeps blank circularity and price unavailable instead of zero", () => {
    const s = defaultStudy(), e = evaluate(s, data);
    expect([e.mci, e.cost]).toEqual([undefined, undefined]);
    const filled = { ...s, layers: s.layers.map((l) => ({ ...l, recycled: 0, recovered: 0, price_m3: 0 })) };
    expect(evaluate(filled, data)).toMatchObject({ cost: 0 });
    expect(evaluate(filled, data).mci).toBeCloseTo(0.1);
  });
  it("reports missing moisture data and out-of-range inputs", () => {
    const codes = evaluate({ ...defaultStudy("brick-eps"), t_in: 45 }, data).notices.map((n) => n.code);
    expect(codes).toEqual(expect.arrayContaining(["vapour_data_missing", "tIn_out_of_range"]));
  });
  it("round-trips an exported manifest to the same result", async () => {
    const s = defaultStudy("clt-glass-fibre"), m = JSON.parse(JSON.stringify(await buildStudyExport("t", s, data))) as { inputs: unknown };
    expect(evaluate(parseStudy(m.inputs, data)!, data).lca.totals).toEqual(evaluate(s, data).lca.totals);
  });
  it.each([null, {}, { ...defaultStudy(), layers: [] }, { ...defaultStudy(), t_in: "20" }, { ...defaultStudy(), layers: [{ ...defaultStudy().layers[0], thermalId: "made-up" }] }])("refuses a broken study file %#", (raw) => {
    expect(parseStudy(raw, data)).toBeNull();
  });
});
