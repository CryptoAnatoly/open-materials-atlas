import { buildStudyManifest } from "@oma/models";
import type { AtlasData } from "./data.tsx";
import type { Study } from "./presets.ts";
import { evaluate } from "./study.tsx";

export function buildStudyExport(title: string, study: Study, data: AtlasData, extra?: unknown) {
  const { records, steady, lca, mci, cost, notices, error } = evaluate(study, data);
  return buildStudyManifest({ title, inputs: study, records, app_version: "0.1.0", results: { steady, lca, material_circularity: mci ?? null, cost_per_m2: cost ?? null, notices, error, ...(extra ? { extra } : {}) } });
}
