import { checkBounds, type Notice } from "./applicability.ts";
import model from "./data/conductivity-surrogate.json" with { type: "json" };

export const conductivitySurrogate = model;
export interface SurrogateResult { value: number; low: number; high: number; coverage: number; ensemble_spread_pct: number; in_domain: boolean; notices: Notice[] }

/** Predicts dry conductivity [W/(m K)] from density and specific heat, with a 90% conformal band. Never for metals. */
export function predictConductivity(density_kg_m3: number, specific_heat_j_kgk: number): SurrogateResult {
  if (!(density_kg_m3 > 0) || !(specific_heat_j_kgk > 0)) throw new Error("Density and specific heat must be above zero.");
  const [rho0, rho1] = model.domain.density_kg_m3 as [number, number], [cp0, cp1] = model.domain.specific_heat_j_kgk as [number, number];
  const x = (Math.log(density_kg_m3) - model.feature_mean[0]!) / model.feature_std[0]!;
  const y = (Math.log(specific_heat_j_kgk) - model.feature_mean[1]!) / model.feature_std[1]!;
  const lnk = model.ensemble.map((w) => w[0]! + w[1]! * x + w[2]! * x * x + w[3]! * y);
  const mean = lnk.reduce((a, b) => a + b, 0) / lnk.length;
  const sd = Math.sqrt(lnk.reduce((a, b) => a + (b - mean) ** 2, 0) / (lnk.length - 1));
  const notices = checkBounds({ rho: density_kg_m3, cp: specific_heat_j_kgk }, {
    rho: { min: rho0, max: rho1, label: "Density", unit: "kg/m³" }, cp: { min: cp0, max: cp1, label: "Specific heat", unit: "J/(kg·K)" },
  });
  const inv = model.domain.inverse_covariance as [[number, number], [number, number]];
  const distance = Math.sqrt(x * x * inv[0][0] + 2 * x * y * inv[0][1] + y * y * inv[1][1]);
  if (notices.length === 0 && distance > model.domain.max_mahalanobis) notices.push({
    severity: "out_of_domain", code: "unusual_combination", message: "This pairing of density and specific heat is unlike the training materials, although each is in range on its own.",
  });
  return {
    value: Math.exp(mean), low: Math.exp(mean - model.conformal_band_ln), high: Math.exp(mean + model.conformal_band_ln),
    coverage: model.nominal_coverage, ensemble_spread_pct: (Math.exp(sd) - 1) * 100, in_domain: notices.length === 0, notices,
  };
}
