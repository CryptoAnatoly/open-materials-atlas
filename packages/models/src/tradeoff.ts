export interface Objective<K extends string = string> { key: K; label: string; unit: string; direction: "min" | "max"; weight: number }
export interface Candidate<K extends string = string> { id: string; label: string; values: Partial<Record<K, number>> }
export interface Ranked<K extends string = string> extends Candidate<K> { pareto: boolean; score: number }
export interface TradeOffResult<K extends string = string> { ranked: Ranked<K>[]; excluded: { id: string; label: string; missing: string[] }[] }

/** Pareto screen plus a min-max weighted score (0 worst, 1 best). Candidates missing an active objective are excluded and listed. */
export function tradeOff<K extends string>(candidates: Candidate<K>[], objectives: Objective<K>[]): TradeOffResult<K> {
  const active = objectives.filter((o) => o.weight > 0);
  if (active.length === 0) throw new Error("Give at least one objective a weight above zero.");
  const excluded: TradeOffResult<K>["excluded"] = [], usable: Candidate<K>[] = [];
  for (const c of candidates) {
    const missing = active.filter((o) => !Number.isFinite(c.values[o.key])).map((o) => o.label);
    if (missing.length) excluded.push({ id: c.id, label: c.label, missing }); else usable.push(c);
  }
  // Orient so that smaller is always better.
  const cost = (c: Candidate<K>, o: Objective<K>) => c.values[o.key]! * (o.direction === "min" ? 1 : -1);
  const range = active.map((o) => { const v = usable.map((c) => cost(c, o)); return [Math.min(...v), Math.max(...v)] as const; });
  const weights = active.reduce((a, o) => a + o.weight, 0);
  const ranked = usable.map((c) => ({
    ...c,
    pareto: !usable.some((o) => o !== c && active.every((k) => cost(o, k) <= cost(c, k)) && active.some((k) => cost(o, k) < cost(c, k))),
    score: active.reduce((a, o, i) => { const [lo, hi] = range[i]!; return a + (o.weight / weights) * (hi === lo ? 1 : (hi - cost(c, o)) / (hi - lo)); }, 0),
  })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return { ranked, excluded };
}

export interface SensitivityRow { key: string; label: string; low: number; high: number }
/** One-at-a-time sensitivity: each input moves by +/- `share` while the others hold. Sorted by swing. */
export function sensitivity(inputs: Record<string, { label: string; value: number }>, evaluate: (v: Record<string, number>) => number, share = 0.2): { base: number; rows: SensitivityRow[] } {
  const base = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.value]));
  const rows = Object.entries(inputs).map(([key, { label, value }]) => ({
    key, label, low: evaluate({ ...base, [key]: value * (1 - share) }), high: evaluate({ ...base, [key]: value * (1 + share) }),
  })).sort((a, b) => Math.abs(b.high - b.low) - Math.abs(a.high - a.low));
  return { base: evaluate(base), rows };
}
