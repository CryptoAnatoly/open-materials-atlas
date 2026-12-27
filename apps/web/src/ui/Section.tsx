import type { SteadyResult } from "@oma/models";
import type { Category } from "@oma/schemas";
import { useEffect, useId, useRef, useState } from "react";
import { fmt } from "../lib/format.ts";

/** Drafting hatches, one per material family, as on an architectural section. */
function Hatch({ id, category }: { id: string; category: Category }) {
  const s = { stroke: "var(--ink)", strokeWidth: 1, fill: "none", opacity: 0.55 };
  switch (category) {
    case "insulation": return <pattern id={id} width="40" height="20" patternUnits="userSpaceOnUse"><path d="M0 0C28 0 40 3 40 5S12 10 0 10 40 13 40 15 12 20 0 20" {...s} /></pattern>;
    case "concrete": return <pattern id={id} width="34" height="34" patternUnits="userSpaceOnUse"><path d="M6 8l5 1-3 4zM24 22l6-2-1 6z" {...s} /><g fill="var(--ink)" opacity="0.5"><circle cx="18" cy="5" r="1" /><circle cx="28" cy="10" r="1" /><circle cx="10" cy="24" r="1" /><circle cx="16" cy="16" r="1.3" /><circle cx="5" cy="31" r="1" /><circle cx="21" cy="31" r="1" /></g></pattern>;
    case "masonry": return <pattern id={id} width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V14M5 0V14" {...s} /></pattern>;
    case "wood": return <pattern id={id} width="24" height="46" patternUnits="userSpaceOnUse"><path d="M4 0c4 12-4 32 0 46M12 0c5 14-5 30 0 46M20 0c3 12-3 34 0 46" {...s} /></pattern>;
    case "gypsum_board": return <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="0.8" fill="var(--ink)" opacity="0.55" /><circle cx="6" cy="6" r="0.8" fill="var(--ink)" opacity="0.55" /></pattern>;
    case "metal": return <pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V5" stroke="var(--ink)" strokeWidth="2.5" opacity="0.7" /></pattern>;
    case "air_layer": return <pattern id={id} width="10" height="10" patternUnits="userSpaceOnUse" />;
    default: return <pattern id={id} width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><path d="M0 0V9" {...s} /></pattern>;
  }
}
const FILL: Partial<Record<Category, string>> = { insulation: "#f4d9a0", concrete: "#c9d1d3", masonry: "#e4b09a", wood: "#e2c49a", gypsum_board: "#e6eaec", metal: "#aebdc6", air_layer: "transparent" };

export interface SectionLayer { name: string; category: Category; thickness_mm: number }
/** Wall section, outside on the left, with the steady temperature line drawn through it. */
export function Section({ layers, steady, t_out, t_in, height = 300 }: { layers: SectionLayer[]; steady?: SteadyResult; t_out: number; t_in: number; height?: number }) {
  const uid = useId().replaceAll(":", ""), box = useRef<HTMLDivElement>(null);
  // One drawing unit is one pixel, so labels stay readable on any screen.
  const [W, setW] = useState(760);
  useEffect(() => { const o = new ResizeObserver(([e]) => { if (e!.contentRect.width > 0) setW(Math.max(280, Math.round(e!.contentRect.width))); }); o.observe(box.current!); return () => o.disconnect(); }, []);
  const side = W < 560 ? 62 : 120, H = W < 560 ? 240 : height + 60, floor = 34;
  const total = layers.reduce((a, l) => a + l.thickness_mm, 0);
  // Thin layers get a minimum width so their hatch stays readable; the caption states true thicknesses.
  const raw = layers.map((l) => Math.max(16, (l.thickness_mm / total) * (W - 2 * side))), scale = (W - 2 * side) / raw.reduce((a, b) => a + b, 0), widths = raw.map((w) => w * scale);
  const xs = widths.reduce<number[]>((a, w) => [...a, a.at(-1)! + w], [side]);
  const lo = Math.min(t_out, t_in) - 3, hi = Math.max(t_out, t_in) + 3, y = (t: number) => 24 + ((hi - t) / (hi - lo)) * (H - floor - 48);
  const line = steady ? [[0, y(t_out)], [side - 26, y(t_out)], ...steady.interfaces.map((p, i) => [xs[i]!, y(p.t_c)]), [W - side + 26, y(t_in)], [W, y(t_in)]] : [];
  return <div ref={box}><svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`Wall section from outside to inside: ${layers.map((l) => `${l.name} ${fmt(l.thickness_mm)} mm`).join(", ")}.${steady ? ` Temperature runs from ${fmt(t_out)} °C outside to ${fmt(t_in)} °C inside.` : ""}`}>
    <defs>{layers.map((l, i) => <Hatch key={i} id={`${uid}${i}`} category={l.category} />)}</defs>
    {layers.map((l, i) => <g key={i}><rect x={xs[i]} y={0} width={widths[i]} height={H - floor} fill={FILL[l.category] ?? "#cfdcd8"} opacity="0.55" /><rect x={xs[i]} y={0} width={widths[i]} height={H - floor} fill={`url(#${uid}${i})`} stroke="var(--ink)" strokeWidth="1.5" />
      {widths[i]! > (W < 560 ? 26 : 30) && <text x={xs[i]! + widths[i]! / 2} y={H - 12} textAnchor="middle" fontSize="13" fill="var(--ink)" className="num">{fmt(l.thickness_mm)}</text>}</g>)}
    <text x={8} y={H - 12} fontSize="13" fill="var(--muted)">Outside</text><text x={W - 8} y={H - 12} textAnchor="end" fontSize="13" fill="var(--muted)">{W < 560 ? "Inside" : "mm, inside"}</text>
    {steady && <><polyline points={line.map((p) => p.join(",")).join(" ")} fill="none" stroke="var(--sheet)" strokeWidth="7" strokeLinejoin="round" /><polyline points={line.map((p) => p.join(",")).join(" ")} fill="none" stroke="var(--s2)" strokeWidth="3" strokeLinejoin="round" />
      {steady.interfaces.map((p, i) => (p.rh ?? 0) > 1 && <circle key={i} cx={xs[i]} cy={y(p.t_c)} r="7" fill="var(--s1)" stroke="var(--sheet)" strokeWidth="2"><title>Condensation risk at {p.label}</title></circle>)}
      <text x={8} y={y(t_out) - 9} fontSize="17" fontWeight="600" fill="var(--ink)">{fmt(t_out)} °C</text><text x={W - 8} y={y(t_in) + 24} textAnchor="end" fontSize="17" fontWeight="600" fill="var(--ink)">{fmt(t_in)} °C</text></>}
  </svg></div>;
}
