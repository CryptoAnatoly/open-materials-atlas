import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FacetIndex, ManifestPart, MaterialRecord, ShardManifest } from "../src/index.ts";

const pub = new URL("../../../apps/web/public/", import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, pub), "utf8"));
const base = {
  schema_version: "1.0.0", id: "x-1a", name: "X", category: "other",
  license: { spdx: "CC0-1.0", status: "stated", attribution: "t" },
  provenance: { tier: "open_directory", source_id: "s", source_title: "s", record_locator: "l", retrieved_on: "2026-01-01" },
};
const ok = (extra: object) => MaterialRecord.safeParse({ ...base, ...extra }).success;

describe("material schema", () => {
  it("accepts a record with no optional domains", () => expect(ok({})).toBe(true));
  it("accepts each optional domain on its own", () => {
    for (const k of ["hygrothermal_voc", "mechanical_acoustic_fire", "circularity_mfa", "health_ieq", "economics_supply", "climate_context"]) expect(ok({ [k]: {} }), k).toBe(true);
    expect(ok({ lca_carbon: { declared_unit: "kg", data_kind: "epd", geography: "SE", gwp_kgco2e: {} } })).toBe(true);
  });
  it.each([
    ["negative conductivity", { hygrothermal_voc: { thermal_conductivity_w_mk: -1 } }],
    ["unknown field", { hygrothermal_voc: { conductivity: 1 } }],
    ["price without currency", { economics_supply: { price_amount: 5 } }],
    ["licence stated but absent", { license: { spdx: null, status: "stated", attribution: "t" } }],
    ["licence marked missing but present", { license: { spdx: "MIT", status: "missing", attribution: "t" } }],
    ["unordered isotherm", { hygrothermal_voc: { moisture_isotherm: { form: "table", points: [[0.5, 1], [0.4, 2]] } } }],
    ["unknown tier", { provenance: { ...base.provenance, tier: "trust_me" } }],
    ["LCA without a declared unit", { lca_carbon: { data_kind: "epd", geography: "SE", gwp_kgco2e: { a1_a3: 1 } } }],
  ])("rejects %s", (_, extra) => expect(ok(extra)).toBe(false));
  it("validates every seed record", () => {
    const rows = z.array(MaterialRecord).parse(read("data/materials.json"));
    expect(rows.length).toBeGreaterThan(400);
  });
  it("keeps committed JSON Schema in step with Zod", () => {
    const file = JSON.parse(readFileSync(new URL("../json-schema/material-record.v1.schema.json", import.meta.url), "utf8"));
    const fresh = JSON.parse(JSON.stringify(z.toJSONSchema(MaterialRecord, { io: "input" })));
    expect(file).toMatchObject(fresh);
  });
});

describe("shard manifests", () => {
  const root = "shards/seed-open-directory/";
  it("parses the Python writer's output and totals agree", () => {
    const m = ShardManifest.parse(read(root + "manifest.json"));
    const shards = m.parts.flatMap((p) => ManifestPart.parse(read(root + p.path)).shards);
    expect(shards.reduce((a, s) => a + s.rows, 0)).toBe(m.total_rows);
    expect(shards).toHaveLength(m.shard_count);
    expect(m.total_rows).toBe(read("data/materials.json").length);
    const facets = FacetIndex.parse(read(root + m.facets_path));
    expect(Object.values(facets.dimensions.category!).reduce((a, v) => a + v.rows, 0)).toBe(m.total_rows);
  });
  it("rejects path traversal", () => {
    const entry = { path: "a/../../b.parquet", sha256: "0".repeat(64), bytes: 1, rows: 1, row_groups: 1, partition: {}, min_id: "a", max_id: "b" };
    expect(ManifestPart.safeParse({ part: 0, shards: [entry] }).success).toBe(false);
  });
});
