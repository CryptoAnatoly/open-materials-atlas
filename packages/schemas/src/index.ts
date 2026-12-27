import { z } from "zod";

/** Canonical record schema. All numeric fields are SI; the unit is the field-name suffix. */
export const SCHEMA_VERSION = "1.0.0";

export const PROVENANCE_TIERS = [
  "verified_literature",
  "open_directory",
  "digitized_curve",
  "computational_bulk",
  "synthetic_smoke_test",
] as const;
export const LICENSE_STATUSES = ["stated", "redistributor_only", "missing"] as const;
export const CATEGORIES = [
  "insulation", "concrete", "masonry", "metal", "wood", "gypsum_board", "glazing", "membrane_sealant",
  "coating_adhesive", "floor_ceiling_finish", "plastic_composite", "soil_aggregate", "air_layer",
  "door_window", "energy_system", "other",
] as const;
export const DECLARED_UNITS = ["kg", "m3", "m2", "m", "MJ", "piece"] as const;
export const EXTENSIONS = [
  "hygrothermal_voc", "mechanical_acoustic_fire", "lca_carbon", "circularity_mfa",
  "health_ieq", "economics_supply", "climate_context",
] as const;

const positive = z.number().positive();
const nonneg = z.number().nonnegative();
const fraction = z.number().min(0).max(1);

export const License = z.strictObject({
  /** SPDX identifier or LicenseRef-*; null when no licence could be established. */
  spdx: z.string().min(1).nullable(),
  status: z.enum(LICENSE_STATUSES),
  attribution: z.string().min(1),
  url: z.url().optional(),
}).refine((l) => (l.status === "missing") === (l.spdx === null), {
  message: "spdx must be null exactly when status is 'missing'",
});

export const Provenance = z.strictObject({
  tier: z.enum(PROVENANCE_TIERS),
  source_id: z.string().min(1),
  source_title: z.string().min(1),
  source_url: z.url().optional(),
  record_locator: z.string().min(1),
  source_version: z.string().optional(),
  retrieved_on: z.iso.date(),
  notes: z.array(z.string()).default([]),
  quality_flags: z.array(z.string().regex(/^[a-z0-9_]+$/)).default([]),
});

export const MoistureIsotherm = z.discriminatedUnion("form", [
  /** Moisture content u [kg/kg] = a*phi^b + c*phi^d */
  z.strictObject({ form: z.literal("empd"), a: z.number(), b: positive, c: z.number(), d: positive }),
  /** [relative humidity 0-1, moisture content kg/m3], strictly increasing in humidity */
  z.strictObject({ form: z.literal("table"), points: z.array(z.tuple([fraction, nonneg])).min(2) })
    .refine((t) => t.points.every((p, i) => i === 0 || p[0] > t.points[i - 1]![0]), "humidity must increase"),
]);

export const HygrothermalVoc = z.strictObject({
  thermal_conductivity_w_mk: positive.optional(),
  density_kg_m3: positive.optional(),
  specific_heat_j_kgk: positive.optional(),
  thermal_resistance_m2k_w: positive.optional(),
  reference_thickness_m: positive.optional(),
  vapour_resistance_factor: z.number().min(1).optional(),
  porosity_m3_m3: fraction.optional(),
  moisture_isotherm: MoistureIsotherm.optional(),
  voc_compound: z.string().optional(),
  voc_diffusivity_m2_s: positive.optional(),
  voc_partition_coefficient: positive.optional(),
  voc_initial_concentration_ug_m3: nonneg.optional(),
});

export const MechanicalAcousticFire = z.strictObject({
  strength_class: z.string().optional(),
  compressive_strength_min_mpa: positive.optional(),
  compressive_strength_max_mpa: positive.optional(),
  /** What the strength numbers mean: a named class, a nominal range, or a test result. */
  strength_basis: z.enum(["class_designation", "nominal_range", "test_result"]).optional(),
  elastic_modulus_gpa: positive.optional(),
  sound_absorption_coefficient: fraction.optional(),
  sound_reduction_index_db: nonneg.optional(),
  fire_reaction_class: z.string().optional(),
  fire_resistance_minutes: nonneg.optional(),
});

/** Life-cycle modules per EN 15978. An absent module is undeclared, not zero. */
export const GwpModules = z.strictObject({
  a1_a3: z.number().optional(), a4: z.number().optional(), a5: z.number().optional(),
  b: z.number().optional(), c: z.number().optional(), d: z.number().optional(),
});

export const LcaCarbon = z.strictObject({
  declared_unit: z.enum(DECLARED_UNITS),
  data_kind: z.enum(["epd", "generic_typical", "generic_conservative", "sector_average"]),
  geography: z.string().min(2),
  reference_year: z.number().int().optional(),
  gwp_kgco2e: GwpModules,
  /** Alternative conservative A1-A3 value published by the same source. */
  gwp_a1_a3_conservative_kgco2e: z.number().optional(),
  acidification_a1_a3: z.number().optional(),
  eutrophication_a1_a3: z.number().optional(),
  smog_a1_a3: z.number().optional(),
  /** Characterisation method for the non-GWP indicators; needed to compare them. */
  other_indicator_method: z.string().optional(),
  description: z.string().optional(),
});

export const CircularityMfa = z.strictObject({
  recycled_content_fraction: fraction.optional(),
  recovery_rate_fraction: fraction.optional(),
  reusable: z.boolean().optional(),
  service_life_years: positive.optional(),
  basis: z.string().optional(),
});

export const HealthIeq = z.strictObject({
  /** Hazard endpoint -> value between 0 and 1 exactly as published. */
  hazard_fractions: z.record(z.string(), fraction).optional(),
  highest_hazard_band: z.enum(["orange", "red", "purple"]).optional(),
  occupational_hazard_flag: z.boolean().optional(),
  voc_emission_label: z.string().optional(),
});

export const EconomicsSupply = z.strictObject({
  price_amount: nonneg.optional(),
  price_currency: z.string().length(3).optional(),
  price_unit: z.enum(DECLARED_UNITS).optional(),
  price_year: z.number().int().optional(),
  price_region: z.string().optional(),
  supply_risk_tags: z.array(z.string()).optional(),
}).refine((e) => e.price_amount === undefined || (e.price_currency && e.price_unit && e.price_year), {
  message: "a price needs currency, unit and year",
});

export const ClimateContext = z.strictObject({
  climate_zones: z.array(z.string()).optional(),
  valid_temperature_c: z.tuple([z.number(), z.number()]).optional(),
  valid_relative_humidity: z.tuple([fraction, fraction]).optional(),
});

export const MaterialRecord = z.strictObject({
  schema_version: z.literal(SCHEMA_VERSION),
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{2,127}$/),
  name: z.string().min(1).max(300),
  category: z.enum(CATEGORIES),
  license: License,
  provenance: Provenance,
  hygrothermal_voc: HygrothermalVoc.optional(),
  mechanical_acoustic_fire: MechanicalAcousticFire.optional(),
  lca_carbon: LcaCarbon.optional(),
  circularity_mfa: CircularityMfa.optional(),
  health_ieq: HealthIeq.optional(),
  economics_supply: EconomicsSupply.optional(),
  climate_context: ClimateContext.optional(),
});

export const LiteratureRecord = z.strictObject({
  schema_version: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  doi: z.string().nullable(),
  title: z.string().nullable(),
  publication_year: z.number().int().nullable(),
  authors: z.array(z.string()),
  venue: z.string().nullable(),
  /** Licence of the work, not of this metadata record. */
  work_license: z.string().nullable(),
  metadata_source: z.enum(["openalex", "crossref"]),
});

export const ShardEntry = z.strictObject({
  path: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_=./-]*\.parquet$/).refine((p) => !p.includes(".."), "no traversal"),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().positive(),
  rows: z.number().int().positive(),
  row_groups: z.number().int().positive(),
  partition: z.record(z.string(), z.string()),
  min_id: z.string(),
  max_id: z.string(),
});
export const ShardManifest = z.strictObject({
  manifest_version: z.literal(1),
  schema_version: z.literal(SCHEMA_VERSION),
  dataset_id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  title: z.string(),
  tier: z.enum(PROVENANCE_TIERS),
  license: License,
  total_rows: z.number().int().nonnegative(),
  total_bytes: z.number().int().nonnegative(),
  shard_count: z.number().int().nonnegative(),
  partition_keys: z.array(z.string()),
  compression: z.literal("zstd"),
  /** Shard listings are paged so the root stays small at any corpus size. */
  parts: z.array(z.strictObject({ path: z.string(), shard_count: z.number().int(), rows: z.number().int() })),
  facets_path: z.string(),
});
export const ManifestPart = z.strictObject({ part: z.number().int(), shards: z.array(ShardEntry) });
export const FacetIndex = z.strictObject({
  /** dimension -> value -> { rows, parts holding at least one matching shard } */
  dimensions: z.record(z.string(), z.record(z.string(), z.strictObject({
    rows: z.number().int(), parts: z.array(z.number().int()),
  }))),
});

export type MaterialRecord = z.infer<typeof MaterialRecord>;
export type LiteratureRecord = z.infer<typeof LiteratureRecord>;
export type HygrothermalVoc = z.infer<typeof HygrothermalVoc>;
export type LcaCarbon = z.infer<typeof LcaCarbon>;
export type MoistureIsotherm = z.infer<typeof MoistureIsotherm>;
export type GwpModules = z.infer<typeof GwpModules>;
export type ShardManifest = z.infer<typeof ShardManifest>;
export type ManifestPart = z.infer<typeof ManifestPart>;
export type ShardEntry = z.infer<typeof ShardEntry>;
export type FacetIndex = z.infer<typeof FacetIndex>;
export type ProvenanceTier = (typeof PROVENANCE_TIERS)[number];
export type LicenseStatus = (typeof LICENSE_STATUSES)[number];
export type Category = (typeof CATEGORIES)[number];
export type DeclaredUnit = (typeof DECLARED_UNITS)[number];
export type ExtensionKey = (typeof EXTENSIONS)[number];
