export interface CircularityInput {
  recycled_content: number; reused_content: number;
  collected_for_recycling: number; collected_for_reuse: number;
  recycling_efficiency: number;
  /** Actual lifetime divided by the industry-average lifetime. */
  utility: number;
}
export interface CircularityResult { mci: number; linear_flow_index: number; virgin_fraction: number; unrecoverable_fraction: number }

/** Material Circularity Indicator, Ellen MacArthur Foundation and Granta method, per unit mass. */
export function materialCircularity(c: CircularityInput): CircularityResult {
  for (const [k, v] of Object.entries(c)) if (k !== "utility" && !(v >= 0 && v <= 1)) throw new Error(`${k} must be between 0 and 1.`);
  if (c.recycled_content + c.reused_content > 1 + 1e-9) throw new Error("Recycled and reused content cannot exceed 100%.");
  if (c.collected_for_recycling + c.collected_for_reuse > 1 + 1e-9) throw new Error("Collection rates cannot exceed 100%.");
  if (!(c.utility > 0) || !(c.recycling_efficiency > 0)) throw new Error("Utility and recycling efficiency must be above zero.");
  const virgin = 1 - c.recycled_content - c.reused_content;
  const wasteDirect = 1 - c.collected_for_recycling - c.collected_for_reuse;
  const wasteCollect = (1 - c.recycling_efficiency) * c.collected_for_recycling;
  const wasteFeed = ((1 - c.recycling_efficiency) * c.recycled_content) / c.recycling_efficiency;
  const waste = wasteDirect + (wasteFeed + wasteCollect) / 2;
  const lfi = (virgin + waste) / (2 + (wasteFeed - wasteCollect) / 2);
  return { mci: Math.max(0, 1 - lfi * (0.9 / c.utility)), linear_flow_index: lfi, virgin_fraction: virgin, unrecoverable_fraction: waste };
}
/** Mass-weighted mean over an assembly. */
export function assemblyCircularity(parts: { mass_kg: number; mci: number }[]): number | undefined {
  const mass = parts.reduce((a, p) => a + p.mass_kg, 0);
  return mass > 0 ? parts.reduce((a, p) => a + p.mass_kg * p.mci, 0) / mass : undefined;
}
