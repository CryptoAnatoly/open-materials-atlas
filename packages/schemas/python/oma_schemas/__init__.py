"""Pydantic mirror of packages/schemas/src/index.ts. Zod is the source of truth; tests keep the two in step."""
from __future__ import annotations

from datetime import date
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import AnyUrl, BaseModel, ConfigDict, Field, model_validator

SCHEMA_VERSION = "1.0.0"


class ProvenanceTier(StrEnum):
    VERIFIED_LITERATURE = "verified_literature"
    OPEN_DIRECTORY = "open_directory"
    DIGITIZED_CURVE = "digitized_curve"
    COMPUTATIONAL_BULK = "computational_bulk"
    SYNTHETIC_SMOKE_TEST = "synthetic_smoke_test"


Category = Literal[
    "insulation", "concrete", "masonry", "metal", "wood", "gypsum_board", "glazing", "membrane_sealant",
    "coating_adhesive", "floor_ceiling_finish", "plastic_composite", "soil_aggregate", "air_layer",
    "door_window", "energy_system", "other",
]
DeclaredUnit = Literal["kg", "m3", "m2", "m", "MJ", "piece"]
Num = Annotated[float, Field(allow_inf_nan=False)]
Pos = Annotated[float, Field(gt=0, allow_inf_nan=False)]
NonNeg = Annotated[float, Field(ge=0, allow_inf_nan=False)]
Fraction = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class License(Strict):
    spdx: Annotated[str, Field(min_length=1)] | None
    status: Literal["stated", "redistributor_only", "missing"]
    attribution: str = Field(min_length=1)
    url: AnyUrl | None = None

    @model_validator(mode="after")
    def _missing_iff_null(self) -> License:
        if (self.status == "missing") != (self.spdx is None):
            raise ValueError("spdx must be null exactly when status is 'missing'")
        return self


class Provenance(Strict):
    tier: ProvenanceTier
    source_id: str = Field(min_length=1)
    source_title: str = Field(min_length=1)
    source_url: AnyUrl | None = None
    record_locator: str = Field(min_length=1)
    source_version: str | None = None
    retrieved_on: date
    notes: list[str] = []
    quality_flags: list[Annotated[str, Field(pattern=r"^[a-z0-9_]+$")]] = []


class EmpdIsotherm(Strict):
    form: Literal["empd"]
    a: Num
    b: Pos
    c: Num
    d: Pos


class TableIsotherm(Strict):
    form: Literal["table"]
    points: list[tuple[Fraction, NonNeg]] = Field(min_length=2)

    @model_validator(mode="after")
    def _increasing(self) -> TableIsotherm:
        if any(b[0] <= a[0] for a, b in zip(self.points, self.points[1:], strict=False)):
            raise ValueError("humidity must increase")
        return self


class HygrothermalVoc(Strict):
    thermal_conductivity_w_mk: Pos | None = None
    density_kg_m3: Pos | None = None
    specific_heat_j_kgk: Pos | None = None
    thermal_resistance_m2k_w: Pos | None = None
    reference_thickness_m: Pos | None = None
    vapour_resistance_factor: Annotated[float, Field(ge=1)] | None = None
    porosity_m3_m3: Fraction | None = None
    moisture_isotherm: Annotated[EmpdIsotherm | TableIsotherm, Field(discriminator="form")] | None = None
    voc_compound: str | None = None
    voc_diffusivity_m2_s: Pos | None = None
    voc_partition_coefficient: Pos | None = None
    voc_initial_concentration_ug_m3: NonNeg | None = None


class MechanicalAcousticFire(Strict):
    strength_class: str | None = None
    compressive_strength_min_mpa: Pos | None = None
    compressive_strength_max_mpa: Pos | None = None
    strength_basis: Literal["class_designation", "nominal_range", "test_result"] | None = None
    elastic_modulus_gpa: Pos | None = None
    sound_absorption_coefficient: Fraction | None = None
    sound_reduction_index_db: NonNeg | None = None
    fire_reaction_class: str | None = None
    fire_resistance_minutes: NonNeg | None = None


class GwpModules(Strict):
    a1_a3: Num | None = None
    a4: Num | None = None
    a5: Num | None = None
    b: Num | None = None
    c: Num | None = None
    d: Num | None = None


class LcaCarbon(Strict):
    declared_unit: DeclaredUnit
    data_kind: Literal["epd", "generic_typical", "generic_conservative", "sector_average"]
    geography: str = Field(min_length=2)
    reference_year: int | None = None
    gwp_kgco2e: GwpModules
    gwp_a1_a3_conservative_kgco2e: Num | None = None
    acidification_a1_a3: Num | None = None
    eutrophication_a1_a3: Num | None = None
    smog_a1_a3: Num | None = None
    other_indicator_method: str | None = None
    description: str | None = None


class CircularityMfa(Strict):
    recycled_content_fraction: Fraction | None = None
    recovery_rate_fraction: Fraction | None = None
    reusable: bool | None = None
    service_life_years: Pos | None = None
    basis: str | None = None


class HealthIeq(Strict):
    hazard_fractions: dict[str, Fraction] | None = None
    highest_hazard_band: Literal["orange", "red", "purple"] | None = None
    occupational_hazard_flag: bool | None = None
    voc_emission_label: str | None = None


class EconomicsSupply(Strict):
    price_amount: NonNeg | None = None
    price_currency: Annotated[str, Field(min_length=3, max_length=3)] | None = None
    price_unit: DeclaredUnit | None = None
    price_year: int | None = None
    price_region: str | None = None
    supply_risk_tags: list[str] | None = None

    @model_validator(mode="after")
    def _price_context(self) -> EconomicsSupply:
        if self.price_amount is not None and not (self.price_currency and self.price_unit and self.price_year):
            raise ValueError("a price needs currency, unit and year")
        return self


class ClimateContext(Strict):
    climate_zones: list[str] | None = None
    valid_temperature_c: tuple[float, float] | None = None
    valid_relative_humidity: tuple[Fraction, Fraction] | None = None


class MaterialRecord(Strict):
    schema_version: Literal["1.0.0"] = SCHEMA_VERSION
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{2,127}$")
    name: str = Field(min_length=1, max_length=300)
    category: Category
    license: License
    provenance: Provenance
    hygrothermal_voc: HygrothermalVoc | None = None
    mechanical_acoustic_fire: MechanicalAcousticFire | None = None
    lca_carbon: LcaCarbon | None = None
    circularity_mfa: CircularityMfa | None = None
    health_ieq: HealthIeq | None = None
    economics_supply: EconomicsSupply | None = None
    climate_context: ClimateContext | None = None

    def to_json_dict(self) -> dict:
        """Absent fields are omitted, never null, to match the Zod schema."""
        out = self.model_dump(mode="json", exclude_none=True)
        out["license"].setdefault("spdx", None)
        return out


class LiteratureRecord(Strict):
    schema_version: Literal["1.0.0"] = SCHEMA_VERSION
    id: str = Field(min_length=1)
    doi: str | None
    title: str | None
    publication_year: int | None
    authors: list[str]
    venue: str | None
    work_license: str | None
    metadata_source: Literal["openalex", "crossref"]
