import { EXTENSIONS, type ExtensionKey, type MaterialRecord } from "@oma/schemas";
import type { Result } from "./units.ts";

export interface FieldDef {
  key: string; label: string; unit: string; domain: ExtensionKey; help: string;
  get: (r: MaterialRecord) => number | string | undefined;
  /** Records with different bases must not be compared. */
  basis?: (r: MaterialRecord) => string | undefined;
}
export const DOMAIN_LABELS: Record<ExtensionKey, string> = {
  hygrothermal_voc: "Heat, moisture, VOC", mechanical_acoustic_fire: "Strength, sound, fire", lca_carbon: "Carbon / LCA",
  circularity_mfa: "Circularity", health_ieq: "Health", economics_supply: "Cost, supply", climate_context: "Climate",
};
const per = (r: MaterialRecord) => r.lca_carbon && `per ${r.lca_carbon.declared_unit}`;
const lcaMethod = (r: MaterialRecord) => r.lca_carbon && `${per(r)}, ${r.lca_carbon.other_indicator_method ?? "method not stated"}`;
const hygro = (key: "thermal_conductivity_w_mk" | "density_kg_m3" | "specific_heat_j_kgk" | "thermal_resistance_m2k_w" | "vapour_resistance_factor") => (r: MaterialRecord) => r.hygrothermal_voc?.[key];

export const FIELDS: FieldDef[] = [
  { key: "conductivity", label: "Thermal conductivity", unit: "W/(m·K)", domain: "hygrothermal_voc", get: hygro("thermal_conductivity_w_mk"), help: "λ: heat flow through 1 m of material per kelvin. Lower insulates better. R = thickness ÷ λ." },
  { key: "density", label: "Density", unit: "kg/m³", domain: "hygrothermal_voc", get: hygro("density_kg_m3"), help: "ρ: mass per volume. Needed to turn carbon per kg into carbon per m²." },
  { key: "specific_heat", label: "Specific heat", unit: "J/(kg·K)", domain: "hygrothermal_voc", get: hygro("specific_heat_j_kgk"), help: "c: heat needed to warm 1 kg by 1 K. Thermal mass = ρ × c × thickness." },
  { key: "resistance", label: "Thermal resistance", unit: "m²·K/W", domain: "hygrothermal_voc", get: hygro("thermal_resistance_m2k_w"), basis: () => "as built by the source", help: "R of the product at the thickness the source lists." },
  { key: "mu", label: "Vapour resistance factor μ", unit: "", domain: "hygrothermal_voc", get: hygro("vapour_resistance_factor"), help: "How many times more the material resists water vapour than still air. sd = μ × thickness." },
  { key: "strength", label: "Compressive strength, lower bound", unit: "MPa", domain: "mechanical_acoustic_fire", get: (r) => r.mechanical_acoustic_fire?.compressive_strength_min_mpa, basis: (r) => r.mechanical_acoustic_fire?.strength_basis?.replaceAll("_", " "), help: "Read from the class or range in the record name. It is a designation, not a test result." },
  { key: "gwp", label: "GWP A1–A3", unit: "kg CO₂e", domain: "lca_carbon", get: (r) => r.lca_carbon?.gwp_kgco2e.a1_a3, basis: per, help: "Greenhouse gases from raw materials to factory gate, per declared unit." },
  { key: "gwp_conservative", label: "GWP A1–A3, conservative", unit: "kg CO₂e", domain: "lca_carbon", get: (r) => r.lca_carbon?.gwp_a1_a3_conservative_kgco2e, basis: per, help: "The source's own higher value for use when no product EPD is available." },
  { key: "gwp_a4", label: "GWP A4 transport", unit: "kg CO₂e", domain: "lca_carbon", get: (r) => r.lca_carbon?.gwp_kgco2e.a4, basis: per, help: "Transport from factory to site, per declared unit." },
  { key: "gwp_d", label: "GWP module D", unit: "kg CO₂e", domain: "lca_carbon", get: (r) => r.lca_carbon?.gwp_kgco2e.d, basis: per, help: "Loads or credits beyond the system boundary. Report it separately and never subtract it from the total." },
  { key: "acidification", label: "Acidification A1–A3", unit: "as published", domain: "lca_carbon", get: (r) => r.lca_carbon?.acidification_a1_a3, basis: lcaMethod, help: "Only comparable within one characterisation method." },
  { key: "recycled", label: "Recycled content", unit: "share", domain: "circularity_mfa", get: (r) => r.circularity_mfa?.recycled_content_fraction, help: "Share of recycled or scrap input stated in the record name." },
  { key: "hazard_band", label: "Highest hazard band", unit: "", domain: "health_ieq", get: (r) => r.health_ieq?.highest_hazard_band, help: "Quartz bands in rising concern: orange, red, purple. No band means none was listed, not that the product is safe." },
  { key: "hazard_max", label: "Largest hazard value", unit: "0–1", domain: "health_ieq", get: (r) => r.health_ieq?.hazard_fractions && Math.max(...Object.values(r.health_ieq.hazard_fractions)), help: "Highest 0–1 figure in the hazard list. The copy we read does not define its basis." },
  { key: "price", label: "Price", unit: "", domain: "economics_supply", get: (r) => r.economics_supply?.price_amount, basis: (r) => r.economics_supply && `${r.economics_supply.price_currency} ${r.economics_supply.price_year} per ${r.economics_supply.price_unit}`, help: "No open price data is loaded." },
];
export const FIELD_BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

export interface ComparisonRow { field: FieldDef; values: (number | string | undefined)[]; bases: (string | undefined)[]; comparable: boolean; reason?: string }

/** Side-by-side values. Rows whose bases differ are marked, never converted silently. */
export function compareRecords(records: MaterialRecord[]): ComparisonRow[] {
  return FIELDS.flatMap((field) => {
    const values = records.map(field.get), bases = records.map((r, i) => (values[i] === undefined ? undefined : field.basis?.(r)));
    if (values.every((v) => v === undefined)) return [];
    const distinct = [...new Set(bases.filter((_, i) => values[i] !== undefined))];
    const comparable = distinct.length <= 1;
    return [{ field, values, bases, comparable, ...(comparable ? {} : { reason: `Different bases: ${distinct.map((d) => d ?? "not stated").join(" / ")}` }) }];
  });
}

/** A1-A3 GWP per kg, only when the record itself holds what the conversion needs. */
export function gwpPerKg(r: MaterialRecord): Result<number> {
  const l = r.lca_carbon, g = l?.gwp_kgco2e.a1_a3;
  if (!l || g === undefined) return { ok: false, reason: "No A1–A3 value." };
  if (l.declared_unit === "kg") return { ok: true, value: g };
  const rho = r.hygrothermal_voc?.density_kg_m3;
  if (l.declared_unit === "m3" && rho) return { ok: true, value: g / rho };
  return { ok: false, reason: `Declared per ${l.declared_unit}; this record has nothing to convert it to kg.` };
}
export const domainsOf = (r: MaterialRecord): ExtensionKey[] => EXTENSIONS.filter((k) => r[k] !== undefined);

/** Rule-based disclosure tags. They describe gaps in the record, not measured supply risk. */
export function disclosureTags(r: MaterialRecord): string[] {
  const tags: string[] = [];
  if (r.license.status !== "stated") tags.push(r.license.status === "missing" ? "licence missing" : "upstream licence unconfirmed");
  if (r.lca_carbon) {
    if (r.lca_carbon.data_kind !== "epd") tags.push("generic, not product-specific");
    if (r.lca_carbon.gwp_kgco2e.c === undefined) tags.push("end of life undeclared");
  }
  if (r.category === "metal" && r.circularity_mfa?.recycled_content_fraction === undefined) tags.push("recycled content undisclosed");
  if ((r.circularity_mfa?.recycled_content_fraction ?? 1) <= 0.2 || /\bprimary$/.test(r.name)) tags.push("primary-material exposure");
  if (r.health_ieq?.occupational_hazard_flag) tags.push("occupational hazard listed");
  return tags;
}
