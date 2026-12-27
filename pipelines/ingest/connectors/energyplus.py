"""EnergyPlus reference datasets: IDF materials, 1999 state electricity factors, NIST price indices, EPW climate."""
from __future__ import annotations

import csv
import re
from collections import defaultdict
from collections.abc import Iterator
from pathlib import Path

from oma_schemas import HygrothermalVoc, License, MaterialRecord, Provenance, ProvenanceTier

from pipelines.ingest.classify import classify, slugify

LICENSE = License(spdx="LicenseRef-EnergyPlus", status="redistributor_only",
                  attribution="EnergyPlus contributors, U.S. Department of Energy; underlying tables as cited in the file",
                  url="https://github.com/NREL/EnergyPlus/blob/develop/LICENSE.txt")
BASE = "https://github.com/NREL/EnergyPlus/blob"


def iter_idf(path: Path) -> Iterator[tuple[int, str, list[str]]]:
    """Yield (line number, class name, fields) one object at a time."""
    fields: list[str] = []
    tail, start = "", 0
    with path.open(encoding="latin-1") as fh:
        for number, line in enumerate(fh, 1):
            text = line.split("!", 1)[0].strip()
            if not text:
                continue
            if not fields and not tail:
                start = number
            for char in re.split(r"([,;])", text):
                if char in ",;" and char:
                    fields.append(tail.strip())
                    tail = ""
                    if char == ";":
                        yield start, fields[0], fields[1:]
                        fields = []
                else:
                    tail += char


def _record(name: str, prefix: str, path: Path, line: int, commit: str, on: str, title: str, props: dict,
            flags: list[str], notes: list[str]) -> MaterialRecord:
    return MaterialRecord(
        id=f"{prefix}-{slugify(name)}", name=name, category=classify(name), license=LICENSE,
        provenance=Provenance(
            tier=ProvenanceTier.OPEN_DIRECTORY, source_id=prefix, source_title=title,
            source_url=f"{BASE}/{commit}/datasets/{path.name}#L{line}",
            record_locator=f"datasets/{path.name}, line {line}, object '{name}'", source_version=commit[:12],
            retrieved_on=on, notes=notes, quality_flags=flags),
        hygrothermal_voc=HygrothermalVoc(**props))


def ashrae_materials(root: Path, commit: str, on: str) -> Iterator[MaterialRecord]:
    path = root / "datasets/ASHRAE_2005_HOF_Materials.idf"
    title = "ASHRAE Handbook of Fundamentals 2005 materials, EnergyPlus reference dataset"
    for line, cls, f in iter_idf(path):
        if cls == "Material":
            props = dict(reference_thickness_m=float(f[2]), thermal_conductivity_w_mk=float(f[3]),
                         density_kg_m3=float(f[4]), specific_heat_j_kgk=float(f[5]))
            yield _record(f[0], "eplus-ashrae2005", path, line, commit, on, title, props, ["upstream_terms_not_stated"], [])
        elif cls in ("Material:NoMass", "Material:AirGap"):
            r = float(f[2] if cls == "Material:NoMass" else f[1])
            yield _record(f[0], "eplus-ashrae2005", path, line, commit, on, title, dict(thermal_resistance_m2k_w=r),
                          ["upstream_terms_not_stated", "resistance_only"],
                          ["The source gives a resistance for this product as built, not a conductivity."])


def moisture_materials(root: Path, commit: str, on: str) -> Iterator[MaterialRecord]:
    path = root / "datasets/MoistureMaterials.idf"
    title = "EnergyPlus moisture material reference dataset"
    hamt: dict[str, dict] = defaultdict(dict)
    lines: dict[str, int] = {}
    for line, cls, f in iter_idf(path):
        kind = cls.rsplit(":", 1)[-1]
        if cls == "MaterialProperty:MoisturePenetrationDepth:Settings":
            a, b, c, d = map(float, f[2:6])
            coated = float(f[8]) > 0
            yield _record(f[0], "eplus-empd", path, line, commit, on, title + " (EMPD)",
                          dict(vapour_resistance_factor=float(f[1]),
                               moisture_isotherm=dict(form="empd", a=a, b=b, c=c, d=d)),
                          ["upstream_terms_not_stated", "density_not_stated"] + (["coating_not_represented"] if coated else []),
                          [f"The source adds a {f[8]} m coating with resistance factor {f[9]}."] if coated else [])
        elif cls == "Material":
            lines[f[0]] = line
            hamt[f[0]].update(reference_thickness_m=float(f[2]), thermal_conductivity_w_mk=float(f[3]),
                              density_kg_m3=float(f[4]), specific_heat_j_kgk=float(f[5]))
        elif cls.startswith("MaterialProperty:HeatAndMoistureTransfer"):
            values = [float(x) for x in f[1:] if x]
            if kind == "Settings":
                hamt[f[0]]["porosity_m3_m3"] = values[0]
            elif kind == "SorptionIsotherm":
                hamt[f[0]]["moisture_isotherm"] = dict(form="table", points=list(zip(values[1::2], values[2::2], strict=True)))
            elif kind == "Diffusion":
                pairs = sorted(zip(values[1::2], values[2::2], strict=True))
                hamt[f[0]]["vapour_resistance_factor"] = pairs[0][1]  # value at the lowest listed humidity
    for name, props in hamt.items():
        yield _record(name, "eplus-hamt", path, lines[name], commit, on, title + " (HAMT)", props, ["upstream_terms_not_stated"],
                      ["Vapour resistance is the value at the lowest listed humidity. Liquid transport is not carried over."])


def electricity_factors(root: Path) -> list[dict]:
    path = root / "datasets/ElectricityUSAEnvironmentalImpactFactors.idf"
    region, out = None, []
    for number, line in enumerate(path.open(encoding="latin-1"), 1):
        if m := re.match(r"! (.+?) 1999 (?:state|national) average electricity", line):
            region = m[1].replace("Louisana", "Louisiana")
        elif region and "!- CO2 Emission Factor {g/MJ}" in line:
            grams = float(line.split(",")[0])
            out.append({"region": region, "reference_year": 1999, "co2_g_per_mj": grams,
                        "co2_kg_per_kwh": round(grams * 3.6 / 1000, 6),
                        "locator": f"datasets/{path.name}, line {number}"})
            region = None
    return out


def price_escalation(root: Path) -> list[dict]:
    path = root / "datasets/LCCusePriceEscalationDataSet2024.idf"
    return [{"series": f[0].strip(), "resource": f[1], "start_year": int(f[2]), "indices": [float(x) for x in f[4:]],
             "locator": f"datasets/{path.name}, line {line}"}
            for line, cls, f in iter_idf(path) if cls == "LifeCycleCost:UsePriceEscalation"]


def climates(root: Path) -> Iterator[dict]:
    for path in sorted((root / "weather").glob("*_TMY3.epw")):
        acc = {m: [0.0, 0.0, 0.0, 0] for m in range(1, 13)}
        with path.open(encoding="latin-1", newline="") as fh:
            reader = csv.reader(fh)
            location = next(reader)
            for row in reader:
                if len(row) < 30:
                    continue
                slot = acc[int(row[1])]
                slot[0] += float(row[6])
                slot[1] += float(row[8])
                slot[2] += float(row[13]) / 1000
                slot[3] += 1
        if any(a[3] < 28 * 24 for a in acc.values()):
            raise ValueError(f"incomplete year in {path.name}")
        stat = path.with_suffix(".stat")  # one station ships without this file; its zone stays unknown
        zone = re.search(r'Climate type "([^"]+)" \(ASHRAE', stat.read_text(encoding="latin-1")) if stat.exists() else None
        yield {
            "id": slugify(path.stem), "name": f"{location[1].strip()}, {location[2].strip()}, {location[3].strip()}",
            "ashrae_zone": zone[1] if zone else None, "latitude": float(location[6]), "longitude": float(location[7]),
            "monthly_temperature_c": [round(a[0] / a[3], 2) for a in acc.values()],
            "monthly_relative_humidity": [round(a[1] / a[3] / 100, 4) for a in acc.values()],
            "monthly_ghi_kwh_m2": [round(a[2], 1) for a in acc.values()],
            "locator": f"weather/{path.name}", "dataset": "NREL TMY3 (2008), as distributed with EnergyPlus"}
