import { checkBounds, type Notice } from "./applicability.ts";

export interface VocInput {
  thickness_m: number; area_m2: number; room_volume_m3: number; air_changes_per_h: number;
  diffusivity_m2_s: number; partition_coefficient: number; initial_concentration_ug_m3: number; hours: number;
}
export interface VocResult { series: { hour: number; air_ug_m3: number }[]; peak_ug_m3: number; peak_hour: number; final_ug_m3: number; emitted_fraction: number; mass_balance_error: number; notices: Notice[] }

/** One-sided diffusion from a homogeneous slab into a well-mixed, ventilated room. The room starts clean and air has no sinks. */
export function vocEmission(v: VocInput): VocResult {
  for (const [k, x] of Object.entries(v)) if (!(x > 0) && !(k === "air_changes_per_h" && x === 0)) throw new Error(`${k} must be above zero.`);
  const N = 60, steps = 1500, hm = 0.0007; // hm [m/s]: about 2.5 m/h, still indoor air
  const notices = checkBounds({ d: v.diffusivity_m2_s, k: v.partition_coefficient, ach: v.air_changes_per_h, load: v.area_m2 / v.room_volume_m3 }, {
    d: { min: 1e-14, max: 1e-8, label: "Diffusivity", unit: "m²/s" },
    k: { min: 1, max: 1e6, label: "Partition coefficient", unit: "" },
    ach: { min: 0.05, max: 20, label: "Air change rate", unit: "per hour" },
    load: { min: 0.01, max: 3, label: "Loading (area / volume)", unit: "m²/m³" },
  });
  // Cells shrink towards the exposed face, where early emission is steep.
  const ratio = 0.92, first = (v.thickness_m * (1 - ratio)) / (1 - ratio ** N);
  const dx = Float64Array.from({ length: N }, (_, i) => first * ratio ** i);
  const C = new Float64Array(N).fill(v.initial_concentration_ug_m3);
  let air = 0, vented = 0, peak = 0, peakHour = 0;
  const loading = v.area_m2 / v.room_volume_m3, n = v.air_changes_per_h / 3600, end = v.hours * 3600;
  const face = 1 / (v.partition_coefficient / hm + dx[N - 1]! / 2 / v.diffusivity_m2_s); // flux = face * (C_last - K * air)
  const series = [{ hour: 0, air_ug_m3: 0 }];
  const total0 = v.initial_concentration_ug_m3 * v.thickness_m;
  let prev = 0;
  for (let s = 1; s <= steps; s++) {
    const time = end * (s / steps) ** 3, dt = time - prev; prev = time; // short steps first
    // Eliminate from the sealed back towards the room, then substitute back.
    const cp = new Float64Array(N), dp = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const gl = i ? v.diffusivity_m2_s / ((dx[i - 1]! + dx[i]!) / 2) : 0, gr = i < N - 1 ? v.diffusivity_m2_s / ((dx[i]! + dx[i + 1]!) / 2) : face;
      const m = dx[i]! / dt, den = m + gl + gr - (i ? gl * cp[i - 1]! : 0);
      cp[i] = gr / den; dp[i] = (m * C[i]! + (i ? gl * dp[i - 1]! : 0)) / den;
    }
    // C_last = dp + cp * K * air ; air balance closes the system.
    const K = v.partition_coefficient, last = N - 1;
    air = (air / dt + loading * face * dp[last]!) / (1 / dt + n + loading * face * K * (1 - cp[last]!));
    C[last] = dp[last]! + cp[last]! * K * air;
    for (let i = N - 2; i >= 0; i--) C[i] = dp[i]! + cp[i]! * C[i + 1]!;
    vented += (air * n * dt) / loading;
    if (air > peak) { peak = air; peakHour = time / 3600; }
    if (s % 10 === 0) series.push({ hour: time / 3600, air_ug_m3: air });
  }
  const left = C.reduce((a, c, i) => a + c * dx[i]!, 0);
  return { series, peak_ug_m3: peak, peak_hour: peakHour, final_ug_m3: air, emitted_fraction: 1 - left / total0, mass_balance_error: Math.abs(total0 - left - vented - air / loading) / total0, notices };
}
