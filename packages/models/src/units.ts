import type { DeclaredUnit } from "@oma/schemas";

type Dimension = "temperature" | "length" | "conductivity" | "density" | "specific_heat" | "u_value" | "r_value" | "pressure" | "energy" | "mass" | "permeance";
interface Unit { dimension: Dimension; factor: number; offset?: number }

/** value_SI = value * factor + offset */
const UNITS = {
  K: { dimension: "temperature", factor: 1 },
  degC: { dimension: "temperature", factor: 1, offset: 273.15 },
  degF: { dimension: "temperature", factor: 5 / 9, offset: 459.67 * 5 / 9 },
  m: { dimension: "length", factor: 1 },
  mm: { dimension: "length", factor: 1e-3 },
  in: { dimension: "length", factor: 0.0254 },
  ft: { dimension: "length", factor: 0.3048 },
  "W/(m.K)": { dimension: "conductivity", factor: 1 },
  "Btu.in/(h.ft2.F)": { dimension: "conductivity", factor: 0.1442278881 },
  "kg/m3": { dimension: "density", factor: 1 },
  "lb/ft3": { dimension: "density", factor: 16.01846337 },
  "J/(kg.K)": { dimension: "specific_heat", factor: 1 },
  "Btu/(lb.F)": { dimension: "specific_heat", factor: 4186.8 },
  "W/(m2.K)": { dimension: "u_value", factor: 1 },
  "Btu/(h.ft2.F)": { dimension: "u_value", factor: 5.678263341 },
  "m2.K/W": { dimension: "r_value", factor: 1 },
  "h.ft2.F/Btu": { dimension: "r_value", factor: 0.1761101838 },
  Pa: { dimension: "pressure", factor: 1 },
  MPa: { dimension: "pressure", factor: 1e6 },
  psi: { dimension: "pressure", factor: 6894.757293168 },
  J: { dimension: "energy", factor: 1 },
  MJ: { dimension: "energy", factor: 1e6 },
  kWh: { dimension: "energy", factor: 3.6e6 },
  kg: { dimension: "mass", factor: 1 },
  lb: { dimension: "mass", factor: 0.45359237 },
} as const satisfies Record<string, Unit>;
export type UnitName = keyof typeof UNITS;

export class IncommensurableUnitsError extends Error {}

export function convert(value: number, from: UnitName, to: UnitName): number {
  const a: Unit = UNITS[from], b: Unit = UNITS[to];
  if (a.dimension !== b.dimension) {
    throw new IncommensurableUnitsError(`Cannot convert ${from} (${a.dimension}) to ${to} (${b.dimension})`);
  }
  return (value * a.factor + (a.offset ?? 0) - (b.offset ?? 0)) / b.factor;
}

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Amount of a declared unit contained in 1 m2 of a layer. Refuses rather than guessing. */
export function declaredUnitsPerSquareMetre(unit: DeclaredUnit, thickness_m: number, density_kg_m3?: number): Result<number> {
  switch (unit) {
    case "m2": return { ok: true, value: 1 };
    case "m3": return { ok: true, value: thickness_m };
    case "kg": return density_kg_m3 === undefined
      ? { ok: false, reason: "The carbon data is per kg, and no density is available to convert it to 1 m²." }
      : { ok: true, value: thickness_m * density_kg_m3 };
    default: return { ok: false, reason: `Carbon data declared per ${unit} cannot be converted to 1 m² of a layer.` };
  }
}
