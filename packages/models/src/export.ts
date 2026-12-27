import { SCHEMA_VERSION, type MaterialRecord } from "@oma/schemas";
import { FIELDS } from "./fields.ts";

type Cell = string | number | boolean | null | undefined;

/** RFC 4180 cell. Text that a spreadsheet would run as a formula is prefixed with an apostrophe. */
export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
export const toCsv = (rows: Cell[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

export function recordsToCsv(records: MaterialRecord[]): string {
  const fields = FIELDS.filter((f) => records.some((r) => f.get(r) !== undefined));
  return toCsv([
    ["id", "name", "category", "provenance_tier", "source", "record_locator", "license_spdx", "license_status", ...fields.flatMap((f) => [`${f.label} [${f.unit}]`, ...(f.basis ? [`${f.label} basis`] : [])])],
    ...records.map((r) => [r.id, r.name, r.category, r.provenance.tier, r.provenance.source_title, r.provenance.record_locator, r.license.spdx, r.license.status,
      ...fields.flatMap((f) => [f.get(r), ...(f.basis ? [f.get(r) === undefined ? undefined : f.basis(r)] : [])])]),
  ]);
}

export interface StudyManifest {
  kind: "open-materials-atlas-study"; app_version: string; schema_version: string; created_at: string;
  title: string; inputs: unknown; results: unknown;
  sources: { id: string; name: string; tier: string; license: string | null; license_status: string; locator: string; url?: string }[];
  disclaimer: string; inputs_sha256: string;
}
/** Everything needed to repeat a study: inputs, results, the records used and a hash of the inputs. */
export async function buildStudyManifest(a: { title: string; inputs: unknown; results: unknown; records: MaterialRecord[]; app_version: string; now?: Date }): Promise<StudyManifest> {
  const bytes = new TextEncoder().encode(JSON.stringify(a.inputs));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return {
    kind: "open-materials-atlas-study", app_version: a.app_version, schema_version: SCHEMA_VERSION, created_at: (a.now ?? new Date()).toISOString(),
    title: a.title, inputs: a.inputs, results: a.results,
    sources: [...new Map(a.records.map((r) => [r.id, r])).values()].map((r) => ({
      id: r.id, name: r.name, tier: r.provenance.tier, license: r.license.spdx, license_status: r.license.status, locator: r.provenance.record_locator,
      ...(r.provenance.source_url ? { url: r.provenance.source_url } : {}),
    })),
    disclaimer: "Screening result. Not a verified EPD, a code-compliance calculation or professional advice.",
    inputs_sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""),
  };
}

const tex = (s: string) => s.replace(/[\\{}%&#$_^~]/g, (c) => ({ "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" })[c] ?? `\\${c}`);
/** BibTeX for the dataset record as we hold it. Only fields present in the record are written. */
export function toBibtex(r: MaterialRecord): string {
  const p = r.provenance, year = r.lca_carbon?.reference_year;
  const lines = [
    `  title = {${tex(`${r.name}: ${p.source_title}`)}}`, `  author = {{${tex(r.license.attribution)}}}`,
    ...(year ? [`  year = {${year}}`] : []), ...(p.source_version ? [`  version = {${tex(p.source_version)}}`] : []),
    ...(p.source_url ? [`  url = {${p.source_url}}`] : []), `  urldate = {${p.retrieved_on}}`,
    `  note = {${tex(`${p.record_locator}. Licence: ${r.license.spdx ?? "missing"} (${r.license.status})`)}}`,
  ];
  return `@misc{${r.id.replace(/[^a-z0-9-]/g, "-")},\n${lines.join(",\n")}\n}`;
}
