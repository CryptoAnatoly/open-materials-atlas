"""Keyword categories. First match wins, so order matters."""
from __future__ import annotations

import re
import unicodedata

RULES: list[tuple[str, str]] = [
    ("energy_system", r"photovoltaic|electricity|diesel|petrol|heating|hvo|fame100|ed95|ethanol|biogas|fuel oil|gasol|pellets"),
    ("coating_adhesive", r"adhesive"),
    ("masonry", r"concrete block|masonry unit|brick"),
    ("concrete", r"^concrete:|^concrete$|concretes|ready.?mix"),
    ("wood", r"wood shingle|shingles: wood|lumber|waferboard"),
    ("floor_ceiling_finish", r"acoustic(al)? tile|lay-in panels|ceiling panels"),
    ("air_layer", r"air ?space|air gap|air resistance"),
    ("door_window", r"^window|^door|exterior door|steel door|door, "),
    ("glazing", r"glass \(|floatglass|insulating glass|fire-resisten glass|igu$|laminated glass|spandrel glass|^glass$"),
    ("membrane_sealant", r"membrane|sealant|seal|gasket|waterstop|barrier|proofing|primer|roofing|flashing|plastic film|shingle|felt|asphalt|firestop|joint"),
    ("insulation", r"insulation|wool\b|glasswool|eps\b|xps\b|polystyrene|polyurethane|isocyanurate|mineral fiber|hemp|cellulose fibre|cellular glass|perlite|vermiculite|expanded rubber|cork|batt"),
    ("gypsum_board", r"gypsum|drywall|plasterboard"),
    ("metal", r"steel|alumin|copper|metal|rebar|cast iron|screws|nails|^iron|brass|zinc|lead\b"),
    ("masonry", r"brick|block|masonry unit|clay|mortar|plaster|stucco|tile, |roof tile|stone|slate|limestone|marble|granite|autoclaved|aerated"),
    ("concrete", r"concrete|cement|screed|terrazzo|hollowcore|columns|beams, |balcon|precast|floor structure|floor plates|wall panel|slabs|grout|sub-floor"),
    ("wood", r"wood|timber|glulam|osb|oriented strand|lvl|joist|fibreboard|fiberboard|particle ?board|hard ?board|spruce|pine|oak|birch|maple|fir\b|ash\b|cypress|cedar|redwood|hemlock|chipboard|bamboo"),
    ("floor_ceiling_finish", r"carpet|flooring|vinyl|linoleum|ceiling|acoustic tile"),
    ("coating_adhesive", r"paint|coating|adhesive|pretreatment|finish"),
    ("plastic_composite", r"plastic|polymer|pvc|polypropylene|polycarbonate|pmma|pex|hdpe|rubber|composite"),
    ("soil_aggregate", r"soil|sand|gravel|granular|aggregate"),
]


def classify(name: str) -> str:
    low = name.lower()
    return next((cat for cat, pattern in RULES if re.search(pattern, low)), "other")


def slugify(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")[:96].strip("-") or "unnamed"
