/** Starter scenarios. Pairings, thicknesses and service lives are editable assumptions, not data from any source. */
export interface StudyLayer {
  uid: string; thermalId: string; lcaId: string | null; moistureId: string | null; thickness_mm: number; life_years: number;
  recycled: number | null; recovered: number | null; price_m3: number | null;
}
export interface Study {
  presetId: string; layers: StudyLayer[]; climateId: string; month: number; t_in: number; rh_in: number; swing: number; days: number; initial_rh: number;
  study_years: number; grid_factor: number | null; grid_label: string; efficiency: number; currency: string;
}
export interface Preset { id: string; name: string; note: string; layers: Omit<StudyLayer, "uid">[] }

const layer = (thermalId: string, lcaId: string | null, thickness_mm: number, life_years = 60): Omit<StudyLayer, "uid"> =>
  ({ thermalId, lcaId, moistureId: null, thickness_mm, life_years, recycled: null, recovered: null, price_m3: null });

export const PRESETS: Preset[] = [
  { id: "timber-cellulose", name: "Timber frame, cellulose fill", note: "Every layer has heat, moisture and carbon data. Studs are not modelled.",
    layers: [layer("eplus-hamt-spruce", "boverket-planed-timber-u-16-coniferous", 22, 40), layer("eplus-hamt-cellulose-insulation", "boverket-cellulose-fibre-blowing-wool-recycled-primary-paper", 200), layer("eplus-hamt-plasterboard", "boverket-gypsum-standard-plasterboard", 12.5, 30)] },
  { id: "concrete-sandwich", name: "Concrete sandwich, glass fibre core", note: "Heavy wall with exposed inner mass. Ties and rebar are not modelled.",
    layers: [layer("eplus-hamt-concrete", "boverket-ready-mix-made-concrete-buildings-c30-37", 70), layer("eplus-hamt-glass-fiber-insulation", "boverket-glasswool-facade-boards", 150), layer("eplus-hamt-concrete", "boverket-ready-mix-made-concrete-buildings-c30-37", 150)] },
  { id: "brick-eps", name: "Brick, EPS and plasterboard", note: "The brick and EPS records have no moisture data, so this wall shows how gaps are reported.",
    layers: [layer("eplus-ashrae2005-m01-100mm-brick", "boverket-bricks", 102), layer("eplus-ashrae2005-insulation-expanded-polystyrene-molded-beads-20kg-m3-density", "boverket-eps-expanded-polystyrene", 120), layer("eplus-hamt-plasterboard", "boverket-gypsum-standard-plasterboard", 12.5, 30)] },
  { id: "clt-glass-fibre", name: "CLT with glass fibre", note: "Uses the spruce record for the thermal and moisture behaviour of CLT.",
    layers: [layer("eplus-hamt-spruce", "boverket-planed-timber-u-16-coniferous", 22, 40), layer("eplus-hamt-glass-fiber-insulation", "boverket-glasswool-facade-boards", 160), layer("eplus-hamt-spruce", "boverket-cross-laminatied-timber-u-12-coniferius", 120)] },
];
let counter = 0;
export const newUid = () => `l${Date.now().toString(36)}${counter++}`;
export const layersOf = (id: string): StudyLayer[] => (PRESETS.find((p) => p.id === id) ?? PRESETS[0]!).layers.map((l) => ({ ...l, uid: newUid() }));
export const defaultStudy = (id = PRESETS[0]!.id): Study => ({
  presetId: id, layers: layersOf(id), climateId: "usa-il-chicago-ohare-intl-ap-725300-tmy3", month: 0, t_in: 20, rh_in: 0.4, swing: 4, days: 60, initial_rh: 0.6,
  study_years: 60, grid_factor: null, grid_label: "", efficiency: 1, currency: "USD",
});

/** Insulation options for the trade-off lab. Each pairs one thermal record with one carbon record. */
export const INSULATION_OPTIONS: { id: string; name: string; thermalId: string; lcaId: string }[] = [
  { id: "cellulose", name: "Cellulose, blown", thermalId: "eplus-hamt-cellulose-insulation", lcaId: "boverket-cellulose-fibre-blowing-wool-recycled-primary-paper" },
  { id: "glass", name: "Glass fibre board", thermalId: "eplus-hamt-glass-fiber-insulation", lcaId: "boverket-glasswool-facade-boards" },
  { id: "eps", name: "EPS, 20 kg/m³", thermalId: "eplus-ashrae2005-insulation-expanded-polystyrene-molded-beads-20kg-m3-density", lcaId: "boverket-eps-expanded-polystyrene" },
  { id: "xps", name: "XPS, HCFC-era data", thermalId: "eplus-ashrae2005-insulation-expanded-polystyrene-extruded-smooth-skin-surface-hcfc-142b-exp", lcaId: "boverket-xps-extruded-polystyrene" },
  { id: "pir", name: "PIR, CFC-era data", thermalId: "eplus-ashrae2005-insulation-cellular-polyisocyanuratei-cfc-11-exp-gaspermeable-facers", lcaId: "boverket-polyisocyanurate-pir-thermal-insulation" },
];
