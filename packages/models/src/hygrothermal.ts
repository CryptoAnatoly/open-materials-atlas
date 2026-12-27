import type { MoistureIsotherm } from "@oma/schemas";
import { checkBounds, type Notice } from "./applicability.ts";

export interface Layer {
  name: string;
  thickness_m: number;
  conductivity_w_mk?: number;
  /** For products listed only as a resistance, such as air spaces. */
  resistance_m2k_w?: number;
  density_kg_m3?: number;
  specific_heat_j_kgk?: number;
  vapour_resistance_factor?: number;
  isotherm?: MoistureIsotherm;
  isAir?: boolean;
}

/** Surface resistances for horizontal heat flow, ISO 6946. */
export const RSI = 0.13, RSE = 0.04;
/** Vapour permeability of still air [kg/(m s Pa)], the rounded value used in ISO 13788. */
const DELTA_AIR = 2e-10;
const LATENT_HEAT = 2.45e6;
/** Vapour transfer coefficients [kg/(m2 s Pa)] from the Lewis relation, 7e-9 * h_c, h_c = 2.5 inside and 20 outside. */
const BETA_IN = 1.75e-8, BETA_OUT = 1.4e-7;

/** Saturation vapour pressure [Pa], ISO 13788 Annex E, temperature in deg C. */
export function saturationPressure(t: number): number {
  return t >= 0 ? 610.5 * Math.exp((17.269 * t) / (237.3 + t)) : 610.5 * Math.exp((21.875 * t) / (265.5 + t));
}

export function layerResistance(l: Layer): number {
  if (l.conductivity_w_mk !== undefined) return l.thickness_m / l.conductivity_w_mk;
  if (l.resistance_m2k_w !== undefined) return l.resistance_m2k_w;
  throw new Error(`${l.name} has neither conductivity nor resistance.`);
}

export interface SteadyInput { layers: Layer[]; t_in_c: number; rh_in: number; t_out_c: number; rh_out: number }
export interface InterfacePoint { label: string; t_c: number; p_sat_pa: number; p_v_pa?: number; rh?: number }
export interface SteadyResult {
  r_total: number; u_value: number; heat_flux_w_m2: number;
  areal_heat_capacity_kj_m2k?: number;
  /** Heat capacity of the inner 100 mm, stopping at the first insulating layer (k < 0.065). */
  effective_inner_capacity_kj_m2k?: number;
  /** Interfaces from outside to inside. */
  interfaces: InterfacePoint[];
  condensation_interfaces: string[];
  vapour_checked: boolean;
  notices: Notice[];
}

/** Steady one-dimensional U-value plus a Glaser-type interface check. Layers run from outside to inside. */
export function steadyAssembly({ layers, t_in_c, rh_in, t_out_c, rh_out }: SteadyInput): SteadyResult {
  if (layers.length === 0) throw new Error("Add at least one layer.");
  for (const l of layers) if (!(l.thickness_m > 0)) throw new Error(`${l.name} needs a thickness above zero.`);
  const resistances = layers.map(layerResistance);
  const r_total = RSE + resistances.reduce((a, b) => a + b, 0) + RSI;
  const q = (t_in_c - t_out_c) / r_total;
  const notices: Notice[] = assemblyNotices(layers, t_in_c, t_out_c, rh_in, rh_out);
  const vapour_checked = layers.every((l) => vapourFactor(l) !== undefined);
  const sd = layers.map((l) => (vapourFactor(l) ?? 0) * l.thickness_m);
  const sdTotal = sd.reduce((a, b) => a + b, 0);
  const pIn = rh_in * saturationPressure(t_in_c), pOut = rh_out * saturationPressure(t_out_c);
  if (!vapour_checked) {
    const missing = layers.filter((l) => vapourFactor(l) === undefined).map((l) => l.name);
    notices.push({ severity: "warning", code: "vapour_data_missing", message: `Condensation was not checked. No vapour resistance for: ${missing.join(", ")}.` });
  }
  const interfaces: InterfacePoint[] = [];
  let r = RSE, s = 0;
  for (let i = 0; i <= layers.length; i++) {
    const t = t_out_c + q * r, p_sat_pa = saturationPressure(t);
    const label = i === 0 ? "Outer surface" : i === layers.length ? "Inner surface" : `${layers[i - 1]!.name} | ${layers[i]!.name}`;
    const p = vapour_checked && sdTotal > 0 ? pOut + ((pIn - pOut) * s) / sdTotal : undefined;
    interfaces.push({ label, t_c: t, p_sat_pa, ...(p === undefined ? {} : { p_v_pa: p, rh: p / p_sat_pa }) });
    if (i < layers.length) { r += resistances[i]!; s += sd[i]!; }
  }
  const massKnown = layers.every((l) => capacity(l) !== undefined);
  if (!massKnown) notices.push({ severity: "info", code: "thermal_mass_incomplete", message: "Thermal mass is not reported because a layer lacks density or specific heat." });
  let effective = 0, depth = 0;
  for (const l of [...layers].reverse()) {
    if (l.isAir || depth >= 0.1 || (l.conductivity_w_mk ?? 0) < 0.065) break;
    const d = Math.min(l.thickness_m, 0.1 - depth);
    effective += d * (capacity(l) ?? 0); depth += d;
  }
  return {
    r_total, u_value: 1 / r_total, heat_flux_w_m2: q, interfaces, vapour_checked, notices,
    condensation_interfaces: interfaces.filter((p) => (p.rh ?? 0) > 1).map((p) => p.label),
    ...(massKnown ? {
      areal_heat_capacity_kj_m2k: layers.reduce((a, l) => a + l.thickness_m * capacity(l)!, 0) / 1000,
      effective_inner_capacity_kj_m2k: effective / 1000,
    } : {}),
  };
}

const vapourFactor = (l: Layer) => l.isAir ? 1 : l.vapour_resistance_factor;
const capacity = (l: Layer) => l.isAir ? 1.2 * 1006
  : l.density_kg_m3 !== undefined && l.specific_heat_j_kgk !== undefined ? l.density_kg_m3 * l.specific_heat_j_kgk : undefined;

function assemblyNotices(layers: Layer[], tIn: number, tOut: number, rhIn: number, rhOut: number): Notice[] {
  const out = checkBounds({ tIn, tOut, rhIn, rhOut }, {
    tIn: { min: 5, max: 35, label: "Indoor temperature", unit: "°C" },
    tOut: { min: -30, max: 50, label: "Outdoor temperature", unit: "°C" },
    rhIn: { min: 0.1, max: 0.95, label: "Indoor relative humidity", unit: "(0–1)" },
    rhOut: { min: 0.05, max: 1, label: "Outdoor relative humidity", unit: "(0–1)" },
  });
  for (const l of layers) {
    out.push(...checkBounds({ t: l.thickness_m }, { t: { min: 0.0005, max: 0.6, label: `${l.name} thickness`, unit: "m" } }));
    if ((l.conductivity_w_mk ?? 0) > 10) out.push({
      severity: "warning", code: "thermal_bridge_risk", message: `${l.name} is highly conductive. Fixings and edges act as thermal bridges, which this one-dimensional model ignores.`,
    });
  }
  return out;
}

/** Moisture content [kg/m3] and its slope with relative humidity. Above saturation a steep storage term holds condensate. */
export function moistureContent(iso: MoistureIsotherm, rh: number, density?: number): { w: number; dw: number } {
  const OVER = 1e4;
  if (rh > 1) { const top = moistureContent(iso, 1, density); return { w: top.w + (rh - 1) * OVER, dw: OVER }; }
  const x = Math.max(rh, 1e-4);
  if (iso.form === "empd") {
    if (density === undefined) throw new Error("This isotherm is per kg of material, so a density is required.");
    return {
      w: density * (iso.a * x ** iso.b + iso.c * x ** iso.d),
      dw: density * (iso.a * iso.b * x ** (iso.b - 1) + iso.c * iso.d * x ** (iso.d - 1)),
    };
  }
  const pts = iso.points[0]![0] > 0 ? [[0, 0] as [number, number], ...iso.points] : iso.points;
  let i = 1;
  while (i < pts.length - 1 && x > pts[i]![0]) i++;
  const [x0, w0] = pts[i - 1]!, [x1, w1] = pts[i]!;
  const slope = (w1 - w0) / (x1 - x0);
  return { w: w0 + slope * (x - x0), dw: slope };
}

export interface TransientInput extends SteadyInput {
  /** Daily outdoor swing around the mean [K]. */
  t_out_amplitude_k: number;
  days: number;
  initial_rh: number;
  step_s?: number;
}
export interface TransientPoint { hour: number; t_out: number; t_surface_in: number; q_in_w_m2: number; moisture_kg_m2?: number; max_rh?: number }
export interface TransientResult {
  mode: "coupled" | "heat_only";
  series: TransientPoint[];
  profile: { x_mm: number; t_c: number; rh?: number; layer: string }[];
  peak_rh?: { value: number; layer: string; hour: number };
  hours_above_80_rh?: number;
  /** Moisture gained minus net boundary inflow, relative to total stored. A solver check. */
  moisture_balance_error?: number;
  notices: Notice[];
}

function solveTridiagonal(a: Float64Array, b: Float64Array, c: Float64Array, d: Float64Array): Float64Array {
  const n = d.length, cp = new Float64Array(n), x = new Float64Array(n);
  let beta = b[0]!;
  x[0] = d[0]! / beta;
  for (let i = 1; i < n; i++) {
    cp[i] = c[i - 1]! / beta;
    beta = b[i]! - a[i]! * cp[i]!;
    x[i] = (d[i]! - a[i]! * x[i - 1]!) / beta;
  }
  for (let i = n - 2; i >= 0; i--) x[i]! -= cp[i + 1]! * x[i + 1]!;
  return x;
}

/**
 * Implicit finite-volume heat and vapour transport through a layered wall. Vapour storage follows each layer's
 * sorption isotherm. Liquid transport, air leakage, rain, sun and freezing are not modelled.
 */
export function transientAssembly(input: TransientInput): TransientResult {
  const { layers, t_in_c, rh_in, t_out_c, rh_out, t_out_amplitude_k, days, initial_rh, step_s = 900 } = input;
  const notices = steadyAssembly(input).notices.filter((n) => n.code !== "vapour_data_missing" && n.code !== "thermal_mass_incomplete");
  notices.push(...checkBounds({ days, t_out_amplitude_k }, {
    days: { min: 1, max: 365, label: "Duration", unit: "days" },
    t_out_amplitude_k: { min: 0, max: 20, label: "Daily temperature swing", unit: "K" },
  }));
  if (days > 730 || !(days > 0)) throw new Error("Choose a duration between 1 and 730 days.");
  const lacking = layers.filter((l) => !l.isAir && (l.vapour_resistance_factor === undefined || !l.isotherm || (l.isotherm.form === "empd" && l.density_kg_m3 === undefined)));
  const coupled = lacking.length === 0;
  if (!coupled) notices.push({ severity: "warning", code: "heat_only", message: `Only heat was simulated. No moisture data for: ${lacking.map((l) => l.name).join(", ")}.` });
  const massless = layers.filter((l) => capacity(l) === undefined);
  if (massless.length) notices.push({ severity: "warning", code: "massless_layer", message: `Treated as having no heat storage because density or specific heat is missing: ${massless.map((l) => l.name).join(", ")}.` });

  interface Cell { dx: number; k: number; cap: number; delta: number; layer: Layer }
  const cells: Cell[] = layers.flatMap((l) => {
    const n = Math.min(40, Math.max(3, Math.ceil(l.thickness_m / 0.01))), dx = l.thickness_m / n;
    const cell: Cell = { dx, k: l.thickness_m / layerResistance(l), cap: (capacity(l) ?? 1.2 * 1006) * dx, delta: DELTA_AIR / (vapourFactor(l) ?? 1), layer: l };
    return Array.from({ length: n }, () => cell);
  });
  const n = cells.length;
  const gT = new Float64Array(n + 1), gV = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const L = cells[i - 1], R = cells[i];
    gT[i] = 1 / ((L ? L.dx / 2 / L.k : RSE) + (R ? R.dx / 2 / R.k : RSI));
    gV[i] = 1 / ((L ? L.dx / 2 / L.delta : 1 / BETA_OUT) + (R ? R.dx / 2 / R.delta : 1 / BETA_IN));
  }
  // Air holds little vapour; give it the ideal-gas storage at 20 deg C rather than an isotherm.
  const store = (c: Cell, rh: number) => c.layer.isAir ? { w: 0.0173 * rh, dw: 0.0173 } : moistureContent(c.layer.isotherm!, rh, c.layer.density_kg_m3);

  let T: Float64Array = new Float64Array(n);
  let acc = RSE;
  const rTot = steadyAssembly(input).r_total;
  for (let i = 0; i < n; i++) { const half = cells[i]!.dx / 2 / cells[i]!.k; acc += half; T[i] = t_out_c + ((t_in_c - t_out_c) * acc) / rTot; acc += half; }
  let phi: Float64Array = new Float64Array(n).fill(initial_rh);
  const latent = new Float64Array(n);
  const total = (p: Float64Array) => { let m = 0; for (let i = 0; i < n; i++) m += store(cells[i]!, p[i]!).w * cells[i]!.dx; return m; };
  const start = coupled ? total(phi) : 0;
  let inflow = 0, peak = { value: -1, layer: "", hour: 0 }, above = 0, unconverged = 0;
  const steps = Math.round((days * 86400) / step_s), every = Math.max(1, Math.round(steps / 240));
  const series: TransientPoint[] = [];
  const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), d = new Float64Array(n);

  for (let s = 1; s <= steps; s++) {
    const hour = (s * step_s) / 3600;
    const tOut = t_out_c + t_out_amplitude_k * Math.sin((2 * Math.PI * (hour - 9)) / 24); // warmest at 15:00
    for (let i = 0; i < n; i++) {
      const cap = cells[i]!.cap / step_s;
      a[i] = i ? -gT[i]! : 0; c[i] = i < n - 1 ? -gT[i + 1]! : 0; b[i] = cap + gT[i]! + gT[i + 1]!;
      d[i] = cap * T[i]! + latent[i]! + (i === 0 ? gT[0]! * tOut : 0) + (i === n - 1 ? gT[n]! * t_in_c : 0);
    }
    T = solveTridiagonal(a, b, c, d);
    if (coupled) {
      const psat = Float64Array.from(T, saturationPressure);
      const pOut = rh_out * saturationPressure(tOut), pIn = rh_in * saturationPressure(t_in_c);
      const w0 = Float64Array.from(phi, (p, i) => store(cells[i]!, p).w);
      let next: Float64Array = phi, converged = false;
      // Mass-conserving (modified Picard) iteration: stored water uses w(rh), not a linearised slope.
      for (let k = 0; k < 60 && !converged; k++) {
        for (let i = 0; i < n; i++) {
          const st = store(cells[i]!, next[i]!), m = (Math.max(st.dw, 1e-2) * cells[i]!.dx) / step_s;
          a[i] = i ? -gV[i]! * psat[i - 1]! : 0;
          c[i] = i < n - 1 ? -gV[i + 1]! * psat[i + 1]! : 0;
          b[i] = m + (gV[i]! + gV[i + 1]!) * psat[i]!;
          d[i] = m * next[i]! - ((st.w - w0[i]!) * cells[i]!.dx) / step_s + (i === 0 ? gV[0]! * pOut : 0) + (i === n - 1 ? gV[n]! * pIn : 0);
        }
        const sol = solveTridiagonal(a, b, c, d);
        let change = 0;
        const relax = k > 15 ? 0.5 : 1;
        const updated = new Float64Array(n);
        for (let i = 0; i < n; i++) { updated[i] = Math.max(1e-4, next[i]! + relax * (sol[i]! - next[i]!)); change = Math.max(change, Math.abs(updated[i]! - next[i]!)); }
        next = updated; converged = change < 1e-8;
      }
      if (!converged) unconverged++;
      phi = next;
      inflow += step_s * (gV[0]! * (pOut - phi[0]! * psat[0]!) + gV[n]! * (pIn - phi[n - 1]! * psat[n - 1]!));
      let wettest = 0;
      for (let i = 0; i < n; i++) {
        latent[i] = (LATENT_HEAT * (store(cells[i]!, phi[i]!).w - w0[i]!) * cells[i]!.dx) / step_s;
        if (phi[i]! > phi[wettest]!) wettest = i;
      }
      if (phi[wettest]! > peak.value) peak = { value: phi[wettest]!, layer: cells[wettest]!.layer.name, hour };
      if (phi[wettest]! > 0.8) above += step_s / 3600;
    }
    if (s % every === 0 || s === steps) {
      const q = gT[n]! * (t_in_c - T[n - 1]!);
      series.push({ hour, t_out: tOut, t_surface_in: t_in_c - q * RSI, q_in_w_m2: q, ...(coupled ? { moisture_kg_m2: total(phi), max_rh: Math.max(...phi) } : {}) });
    }
  }
  let x = 0;
  const profile = cells.map((cell, i) => { x += cell.dx; return { x_mm: (x - cell.dx / 2) * 1000, t_c: T[i]!, layer: cell.layer.name, ...(coupled ? { rh: phi[i]! } : {}) }; });
  if (!coupled) return { mode: "heat_only", series, profile, notices };
  if (peak.value > 1) notices.push({ severity: "out_of_domain", code: "saturated", message: `${peak.layer} reached saturation. Liquid water moves in ways this model leaves out, so treat it as a risk flag only.` });
  for (const l of layers) {
    const last = l.isotherm?.form === "table" ? l.isotherm.points.at(-1)![0] : undefined;
    const wettest = Math.max(...profile.filter((p) => p.layer === l.name).map((p) => p.rh ?? 0));
    if (last !== undefined && wettest > last) notices.push({ severity: "warning", code: "isotherm_extrapolated", message: `${l.name} ended above ${Math.round(last * 100)}% humidity, past its last measured sorption point.` });
  }
  if (unconverged) notices.push({ severity: "warning", code: "not_converged", message: `${unconverged} of ${steps} time steps did not fully converge.` });
  const end = total(phi);
  return { mode: "coupled", series, profile, notices, peak_rh: peak, hours_above_80_rh: above, moisture_balance_error: Math.abs(end - start - inflow) / Math.max(end, 1e-9) };
}
