export type Severity = "info" | "warning" | "out_of_domain";
export interface Notice { severity: Severity; code: string; message: string }

export interface Bound { min: number; max: number; label: string; unit: string }

/** Range guard: reports each input outside the range the model was built for. */
export function checkBounds(values: Record<string, number | undefined>, bounds: Record<string, Bound>): Notice[] {
  return Object.entries(bounds).flatMap(([key, b]) => {
    const v = values[key];
    if (v === undefined) return [];
    if (!Number.isFinite(v)) return [{ severity: "out_of_domain" as const, code: `${key}_invalid`, message: `${b.label} is not a number.` }];
    if (v >= b.min && v <= b.max) return [];
    return [{
      severity: "out_of_domain" as const, code: `${key}_out_of_range`,
      message: `${b.label} is ${fmt(v)} ${b.unit}. This model is intended for ${fmt(b.min)} to ${fmt(b.max)} ${b.unit}.`.replace(/ +\./g, "."),
    }];
  });
}
const fmt = (n: number) => Number(n.toPrecision(4)).toLocaleString("en-US", { maximumSignificantDigits: 4 });
export const isOutOfDomain = (n: Notice[]) => n.some((x) => x.severity === "out_of_domain");
