"""Boverket and Quartz datasets as redistributed in the BHoM LifeCycleAssessment_Toolkit."""
from __future__ import annotations

import json
import math
import re
from collections.abc import Iterator
from pathlib import Path

from oma_schemas import (
    CircularityMfa,
    GwpModules,
    HealthIeq,
    LcaCarbon,
    License,
    MaterialRecord,
    MechanicalAcousticFire,
    Provenance,
    ProvenanceTier,
)

from pipelines.ingest.classify import classify, slugify

UNITS = {"Mass": "kg", "Volume": "m3", "Area": "m2", "Length": "m", "Energy": "MJ", "Item": "piece"}
BASE = "https://github.com/BHoM/LifeCycleAssessment_Toolkit/blob"
PSI_TO_MPA = 0.006894757293168


def _license(who: str) -> License:
    return License(spdx="LGPL-3.0-only", status="redistributor_only",
                   attribution=f"{who}; redistributed by BHoM LifeCycleAssessment_Toolkit contributors",
                   url="https://github.com/BHoM/LifeCycleAssessment_Toolkit/blob/main/LICENSE")


def _metric(row: dict, name: str) -> dict:
    found = [m for m in row["EnvironmentalMetrics"] if m["_t"].endswith("." + name)]
    return found[0] if found else {}


def recycled_from_name(name: str) -> CircularityMfa | None:
    if m := re.search(r"(\d+)\s*% scrap", name):
        return CircularityMfa(recycled_content_fraction=int(m[1]) / 100, basis="Scrap share stated in the record name")
    if m := re.search(r"(\d+)\s*% primary", name):
        return CircularityMfa(recycled_content_fraction=round(1 - int(m[1]) / 100, 4),
                              basis="One minus the primary share stated in the record name")
    return None


def strength_from_name(name: str) -> MechanicalAcousticFire | None:
    if m := re.search(r"\bC(\d+)/(\d+)\b", name):
        return MechanicalAcousticFire(strength_class=m[0], strength_basis="class_designation",
                                      compressive_strength_min_mpa=int(m[1]))
    if m := re.search(r"([\d,]+)\s*-\s*([\d,]+)\s*psi", name):
        lo, hi = (round(int(x.replace(",", "")) * PSI_TO_MPA, 3) for x in m.groups())
        return MechanicalAcousticFire(strength_class=m[0], strength_basis="nominal_range",
                                      compressive_strength_min_mpa=lo, compressive_strength_max_mpa=hi)
    return None


def boverket(root: Path, commit: str, on: str) -> Iterator[MaterialRecord]:
    folder = root / "DataSets/LifeCycleAssessment/Boverket"
    # Each file is well under 1 MB, so parsing it whole stays within the batch budget.
    typical = json.loads((folder / "Boverket_Typical.json").read_text(encoding="utf-8-sig"))
    conservative = {r["Name"]: _metric(r, "ClimateChangeTotalMetric").get("A1toA3")
                    for r in json.loads((folder / "Boverket_Conservative.json").read_text(encoding="utf-8-sig"))["Data"]}
    version, seen = typical["SourceInformation"]["Version"], {}
    for index, row in enumerate(typical["Data"]):
        name = " ".join(row["Name"].split())
        slug = slugify(name)
        seen[slug] = seen.get(slug, 0) + 1
        gwp, extra = _metric(row, "ClimateChangeTotalMetric"), row["Fragments"][0]
        yield MaterialRecord(
            id=f"boverket-{slug}" + (f"-{seen[slug]}" if seen[slug] > 1 else ""), name=name, category=classify(name),
            license=_license("Boverket, Sweden"),
            provenance=Provenance(
                tier=ProvenanceTier.OPEN_DIRECTORY, source_id="boverket",
                source_title="Boverket climate database, generic data", source_version=version, retrieved_on=on,
                source_url=f"{BASE}/{commit}/DataSets/LifeCycleAssessment/Boverket/Boverket_Typical.json",
                record_locator=f"Boverket_Typical.json, Data[{index}]",
                notes=["A5 holds only the A5.3 (site waste) value the source publishes."],
                quality_flags=["upstream_terms_not_stated", "a5_waste_only"]),
            lca_carbon=LcaCarbon(
                declared_unit=UNITS[row["QuantityType"]], data_kind="generic_typical", geography="SE",
                reference_year=extra["ReferenceYear"],
                gwp_kgco2e=GwpModules(a1_a3=gwp["A1toA3"], a4=gwp["A4"], a5=gwp["A5_3"]),
                gwp_a1_a3_conservative_kgco2e=conservative.get(row["Name"]),
                description=" ".join(extra["Description"].split()) or None),
            circularity_mfa=recycled_from_name(name), mechanical_acoustic_fire=strength_from_name(name))


def quartz(root: Path, commit: str, on: str) -> Iterator[MaterialRecord]:
    lca = json.loads((root / "DataSets/LifeCycleAssessment/Quartz.json").read_text(encoding="utf-8-sig"))
    health = {r["Name"]: r for r in json.loads(
        (root / "DataSets/HealthyMaterials/QuartzElementHealthData.json").read_text(encoding="utf-8-sig"))["Data"]}
    for index, row in enumerate(lca["Data"]):
        name = " ".join(row["Name"].split())
        gwp = _metric(row, "ClimateChangeTotalMetric")
        raw = health.get(row["Name"], {})
        hazards = {re.sub(r"(?<!^)(?=[A-Z])", "_", k).lower(): v for k, v in raw.items()
                   if isinstance(v, float) and not math.isnan(v) and v > 0}
        bands = [b for b in ("purple", "red", "orange") if any(k.endswith(b) for k in hazards)]
        yield MaterialRecord(
            id=f"quartz-{slugify(name)}", name=name, category=classify(name), license=_license("Quartz Project"),
            provenance=Provenance(
                tier=ProvenanceTier.OPEN_DIRECTORY, source_id="quartz", source_title="Quartz Common Products Database",
                source_version=lca["SourceInformation"]["Version"], retrieved_on=on,
                source_url=f"{BASE}/{commit}/DataSets/LifeCycleAssessment/Quartz.json",
                record_locator=f"Quartz.json, Data[{index}]; hazards joined by exact name from QuartzElementHealthData.json",
                notes=["Hazard values are the source's 0-1 figures. The copy we read does not define their basis."],
                quality_flags=["upstream_terms_not_stated", "hazard_basis_not_defined"]),
            lca_carbon=LcaCarbon(
                declared_unit=UNITS[row["QuantityType"]], data_kind="sector_average", geography="US",
                gwp_kgco2e=GwpModules(a1_a3=gwp["A1toA3"], d=gwp.get("D")),
                acidification_a1_a3=_metric(row, "AcidificationMetric").get("A1toA3"),
                eutrophication_a1_a3=_metric(row, "EutrophicationTRACIMetric").get("A1toA3"),
                smog_a1_a3=_metric(row, "PhotochemicalOzoneCreationTRACIMetric").get("A1toA3"),
                other_indicator_method="TRACI"),
            health_ieq=HealthIeq(hazard_fractions=hazards, highest_hazard_band=bands[0] if bands else None,
                                 occupational_hazard_flag=any("occupational" in k for k in hazards)) if hazards else None,
            mechanical_acoustic_fire=strength_from_name(name))
