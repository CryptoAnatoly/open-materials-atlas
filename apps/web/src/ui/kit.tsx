import type { Notice } from "@oma/models";
import type { MaterialRecord } from "@oma/schemas";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LICENSES, TIERS } from "../lib/format.ts";

/** Help text on hover or focus. Fixed positioning keeps it inside the window and out of scrolling tables' clipping. */
export function Help({ text, label }: { text: string; label: string }) {
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  const id = useId();
  const show = (e: { currentTarget: HTMLElement }) => { const r = e.currentTarget.getBoundingClientRect(), half = 120; setAt({ left: Math.min(Math.max(r.left + r.width / 2, half + 8), document.documentElement.clientWidth - half - 8), bottom: window.innerHeight - r.top + 8 }); };
  const hide = () => setAt(null);
  return <><button type="button" aria-label={`About ${label}`} aria-describedby={id} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onClick={show} onKeyDown={(e) => { if (e.key === "Escape") hide(); }} className="relative ml-1 inline-grid size-4 place-items-center rounded-full border border-muted align-middle text-[10px] leading-none font-semibold text-muted after:absolute after:-inset-1.5">?</button>
    <span id={id} role="tooltip" hidden={!at} style={at ?? undefined} className="pointer-events-none fixed z-50 w-60 -translate-x-1/2 rounded-md bg-ink px-3 py-2 text-left text-xs leading-snug font-normal text-sheet">{text}</span></>;
}
export function Field({ label, help, unit, children }: { label: string; help?: string; unit?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div><div className="mb-1 text-sm"><label htmlFor={id} className="font-medium">{label}</label>{unit && <span className="text-muted"> ({unit})</span>}{help && <Help text={help} label={label} />}</div>{children(id)}</div>;
}
/** Number input that keeps a half-typed value locally and only reports valid numbers. */
export function NumberField(p: { label: string; unit?: string; help?: string; value: number | null; min: number; max: number; step?: number; nullable?: boolean; onChange: (v: number | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (p.value === null ? "" : String(p.value));
  const parsed = shown.trim() === "" ? null : Number(shown);
  const bad = parsed === null ? !p.nullable : !Number.isFinite(parsed) || parsed < p.min || parsed > p.max;
  return <Field label={p.label} unit={p.unit} help={p.help}>{(id) => <>
    <input id={id} className="field num" type="number" inputMode="decimal" value={shown} min={p.min} max={p.max} step={p.step ?? "any"} placeholder={p.nullable ? "Not set" : undefined} aria-invalid={bad} aria-describedby={bad ? `${id}-e` : undefined}
      onChange={(e) => { setText(e.target.value); const v = e.target.value.trim() === "" ? null : Number(e.target.value); if (v === null ? p.nullable : Number.isFinite(v) && v >= p.min && v <= p.max) p.onChange(v); }} onBlur={() => { if (!bad) setText(null); }} />
    {bad && <span id={`${id}-e`} className="text-xs">Enter a number from {p.min} to {p.max}. The last valid value is in use.</span>}
  </>}</Field>;
}
const NOTICE = { info: ["Note", "--info-bg", "--info-line"], warning: ["Check", "--warn-bg", "--warn-line"], out_of_domain: ["Outside range", "--bad-bg", "--bad-line"] } as const;
export function Notices({ items }: { items: Notice[] }) {
  const unique = [...new Map(items.map((n) => [n.message, n])).values()].sort((a, b) => ["out_of_domain", "warning", "info"].indexOf(a.severity) - ["out_of_domain", "warning", "info"].indexOf(b.severity));
  if (!unique.length) return null;
  return <ul className="space-y-1.5" aria-label="Notes on this result">{unique.map((n) => { const [label, bg, line] = NOTICE[n.severity]; return <li key={n.message} className="flex gap-2 border-l-4 px-3 py-1.5 text-sm" style={{ background: `var(${bg})`, borderColor: `var(${line})` }}><strong className="shrink-0">{label}</strong><span>{n.message}</span></li>; })}</ul>;
}
export function ProvenanceTags({ r }: { r: MaterialRecord }) {
  const tier = TIERS[r.provenance.tier]!, lic = LICENSES[r.license.status]!;
  return <span className="flex flex-wrap gap-1 text-xs"><span title={tier.help} className="rounded bg-tint px-1.5 py-0.5">{tier.label}</span><span title={lic.help} className={`rounded border px-1.5 py-0.5 ${r.license.status === "stated" ? "border-line" : "border-dashed border-muted"}`}>{lic.label}</span></span>;
}
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => { if (state === "idle") return; const t = setTimeout(() => setState("idle"), 2500); return () => clearTimeout(t); }, [state]);
  return <button type="button" className="btn" onClick={() => navigator.clipboard.writeText(text).then(() => setState("done"), () => setState("failed"))}><span aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Copy blocked by the browser" : label}</span></button>;
}
export function PageHead({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => { document.title = `${title} | Open Materials Atlas`; }, [title]);
  return <header className="mb-6 max-w-3xl"><h1>{title}</h1><p className="mt-3 text-base text-muted">{children}</p></header>;
}
export function Stat({ label, value, unit, help }: { label: string; value: string; unit?: string; help?: string }) {
  const none = value === "No data";
  return <div><dt className="text-sm text-muted">{label}{help && <Help text={help} label={label} />}</dt><dd className={none ? "text-base text-muted" : "text-2xl font-semibold"} style={{ fontStretch: "88%" }}>{value}{unit && !none && <span className="ml-1 text-sm font-normal text-muted">{unit}</span>}</dd></div>;
}
/** Wide tables scroll inside their own box, reachable by keyboard. */
export const Scroll = ({ label, children }: { label: string; children: ReactNode }) => <div role="region" aria-label={label} tabIndex={0} className="relative overflow-x-auto">{children}</div>;

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} className="mr-0 ml-auto h-dvh max-h-none w-full max-w-xl bg-sheet text-ink backdrop:bg-black/40">
    <div className="p-5"><div className="mb-4 flex items-start justify-between gap-4"><h2>{title}</h2><button className="btn" onClick={onClose}>Close</button></div>{children}</div></dialog>;
}
