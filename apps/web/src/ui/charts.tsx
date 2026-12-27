import { useState, type ReactElement, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { fmt } from "../lib/format.ts";

const axis = { stroke: "var(--line)", tick: { fill: "var(--muted)", fontSize: 12 }, tickLine: false } as const;
const tip = { contentStyle: { background: "var(--sheet)", border: "1px solid var(--line)", borderRadius: 6, color: "var(--ink)", fontSize: 13 }, labelStyle: { color: "var(--muted)" }, itemStyle: { color: "var(--ink)" } } as const;
const legend = { formatter: (v: string) => <span style={{ color: "var(--ink)", fontSize: 13 }}>{v}</span> };

/** A chart plus its data as a table, so no value is reachable by colour or hover alone. */
export function Figure({ title, caption, height = 280, columns, rows, children }: { title: string; caption?: ReactNode; height?: number; columns: string[]; rows: (string | number)[][]; children: ReactElement }) {
  const [table, setTable] = useState(false);
  return <figure className="min-w-0"><div className="mb-2 flex items-start justify-between gap-3"><figcaption><h3>{title}</h3>{caption && <p className="text-sm text-muted">{caption}</p>}</figcaption><button type="button" className="btn no-print shrink-0" aria-pressed={table} onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</button></div>
    {table ? <div className="overflow-auto" style={{ maxHeight: height }} tabIndex={0} role="region" aria-label={`${title}, data`}><table className="data num"><thead><tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{typeof v === "number" ? fmt(v, 4) : v}</td>)}</tr>)}</tbody></table></div>
      : <div style={{ height }} role="img" aria-label={`${title}. Use “Show table” to read the values.`}><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></div>}
  </figure>;
}

export interface Series { key: string; label: string; color: string }
export function Lines({ title, caption, data, x, xLabel, yLabel, series, reference, height }: { title: string; caption?: ReactNode; data: Record<string, number>[]; x: string; xLabel: string; yLabel: string; series: Series[]; reference?: { y: number; label: string }; height?: number }) {
  return <Figure title={title} caption={caption} height={height} columns={[xLabel, ...series.map((s) => s.label)]} rows={data.map((d) => [d[x]!, ...series.map((s) => d[s.key] ?? "No data")])}>
    <LineChart data={data} margin={{ top: 12, right: 16, bottom: 20, left: 4 }}><CartesianGrid stroke="var(--grid)" vertical={false} />
      <XAxis dataKey={x} type="number" domain={["dataMin", "dataMax"]} {...axis} tickFormatter={(v: number) => fmt(v)} label={{ value: xLabel, position: "insideBottom", offset: -12, fill: "var(--muted)", fontSize: 12 }} />
      <YAxis {...axis} width={56} domain={["auto", "auto"]} tickFormatter={(v: number) => fmt(v)} label={{ value: yLabel, angle: -90, position: "insideLeft", fill: "var(--muted)", fontSize: 12, style: { textAnchor: "middle" } }} />
      <Tooltip {...tip} formatter={(v) => fmt(Number(v))} labelFormatter={(v) => `${xLabel}: ${fmt(Number(v))}`} />{series.length > 1 && <Legend verticalAlign="top" align="left" {...legend} />}
      {reference && <ReferenceLine y={reference.y} stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="6 4" ifOverflow="extendDomain" label={{ value: reference.label, position: "insideTopRight", fill: "var(--muted)", fontSize: 12 }} />}
      {series.map((s) => <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} />)}
    </LineChart></Figure>;
}
export function StackedBars({ title, caption, data, series, unit, height }: { title: string; caption?: ReactNode; data: ({ name: string } & Record<string, number | string>)[]; series: Series[]; unit: string; height?: number }) {
  return <Figure title={title} caption={caption} height={height ?? 90 + data.length * 44} columns={["", ...series.map((s) => `${s.label} (${unit})`)]} rows={data.map((d) => [d.name, ...series.map((s) => d[s.key] ?? 0)])}>
    <BarChart data={data} layout="vertical" stackOffset="sign" margin={{ top: 4, right: 24, bottom: 20, left: 4 }}><CartesianGrid stroke="var(--grid)" horizontal={false} />
      <XAxis type="number" {...axis} tickFormatter={(v: number) => fmt(v)} label={{ value: unit, position: "insideBottom", offset: -12, fill: "var(--muted)", fontSize: 12 }} /><YAxis type="category" dataKey="name" width={132} {...axis} /><Tooltip {...tip} cursor={{ fill: "var(--tint)" }} formatter={(v) => `${fmt(Number(v))} ${unit}`} /><Legend verticalAlign="top" align="left" {...legend} />
      {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} stroke="var(--sheet)" strokeWidth={2} maxBarSize={24} isAnimationActive={false} />)}
    </BarChart></Figure>;
}
export function Tornado({ title, caption, base, rows, unit }: { title: string; caption?: ReactNode; base: number; rows: { label: string; low: number; high: number }[]; unit: string }) {
  const data = rows.map((r) => ({ name: r.label, low: r.low - base, high: r.high - base }));
  return <Figure title={title} caption={caption} height={90 + rows.length * 44} columns={["Input", `20% lower (${unit})`, `20% higher (${unit})`]} rows={rows.map((r) => [r.label, r.low, r.high])}>
    <BarChart data={data} layout="vertical" stackOffset="sign" margin={{ top: 4, right: 24, bottom: 20, left: 4 }}><CartesianGrid stroke="var(--grid)" horizontal={false} />
      <XAxis type="number" {...axis} tickFormatter={(v: number) => fmt(base + v)} label={{ value: unit, position: "insideBottom", offset: -12, fill: "var(--muted)", fontSize: 12 }} /><YAxis type="category" dataKey="name" width={150} {...axis} /><Tooltip {...tip} cursor={{ fill: "var(--tint)" }} formatter={(v) => `${fmt(base + Number(v))} ${unit}`} /><Legend verticalAlign="top" align="left" {...legend} /><ReferenceLine x={0} stroke="var(--muted)" />
      <Bar dataKey="low" name="Input 20% lower" stackId="t" fill="var(--s1)" maxBarSize={20} isAnimationActive={false} /><Bar dataKey="high" name="Input 20% higher" stackId="t" fill="var(--s2)" maxBarSize={20} isAnimationActive={false} />
    </BarChart></Figure>;
}
export function Bars({ title, caption, data, unit, highlight }: { title: string; caption?: ReactNode; data: { name: string; value: number }[]; unit: string; highlight?: string }) {
  return <Figure title={title} caption={caption} height={60 + data.length * 30} columns={["", unit]} rows={data.map((d) => [d.name, d.value])}>
    <BarChart data={data} layout="vertical" margin={{ top: 4, right: 56, bottom: 20, left: 4 }}><XAxis type="number" {...axis} tickFormatter={(v: number) => fmt(v)} label={{ value: unit, position: "insideBottom", offset: -12, fill: "var(--muted)", fontSize: 12 }} /><YAxis type="category" dataKey="name" width={190} interval={0} {...axis} /><Tooltip {...tip} cursor={{ fill: "var(--tint)" }} formatter={(v) => [`${fmt(Number(v))} ${unit}`, ""]} separator="" />
      <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={18} minPointSize={1} isAnimationActive={false}>{data.map((d) => <Cell key={d.name} fill={!highlight || d.name === highlight ? "var(--s1)" : "var(--context)"} />)}<LabelList dataKey="value" position="right" formatter={(v) => fmt(Number(v))} fill="var(--ink)" fontSize={12} /></Bar>
    </BarChart></Figure>;
}
export interface Point { x: number; y: number; label: string; pareto: boolean }
export function ParetoChart({ title, caption, points, xLabel, yLabel }: { title: string; caption?: ReactNode; points: Point[]; xLabel: string; yLabel: string }) {
  const on = points.filter((p) => p.pareto), off = points.filter((p) => !p.pareto);
  return <Figure title={title} caption={caption} height={380} columns={["Option", xLabel, yLabel, "On the Pareto front"]} rows={points.map((p) => [p.label, p.x, p.y, p.pareto ? "Yes" : "No"])}>
    <ScatterChart margin={{ top: 12, right: 24, bottom: 24, left: 8 }}><CartesianGrid stroke="var(--grid)" />
      <XAxis type="number" dataKey="x" domain={["auto", "auto"]} {...axis} tickFormatter={(v: number) => fmt(v)} label={{ value: xLabel, position: "insideBottom", offset: -14, fill: "var(--muted)", fontSize: 12 }} /><YAxis type="number" dataKey="y" domain={["auto", "auto"]} {...axis} width={60} tickFormatter={(v: number) => fmt(v)} label={{ value: yLabel, angle: -90, position: "insideLeft", fill: "var(--muted)", fontSize: 12, style: { textAnchor: "middle" } }} />
      <Tooltip cursor={{ stroke: "var(--line)" }} content={({ payload }) => { const p = payload?.[0]?.payload as Point | undefined; return p ? <div className="rounded-md border border-line bg-sheet px-3 py-2 text-sm"><strong>{p.label}</strong><br />{xLabel}: {fmt(p.x)}<br />{yLabel}: {fmt(p.y)}<br />{p.pareto ? "On the Pareto front" : "Beaten by another option"}</div> : null; }} />
      <Legend verticalAlign="top" align="left" {...legend} /><Scatter name="Beaten by another option" data={off} fill="var(--context)" stroke="var(--sheet)" strokeWidth={2} isAnimationActive={false} /><Scatter name="On the Pareto front" data={on} fill="var(--s1)" stroke="var(--sheet)" strokeWidth={2} shape="diamond" isAnimationActive={false} />
    </ScatterChart></Figure>;
}
