export const fmt = (v: number | undefined | null, digits = 3): string => (v === undefined || v === null || !Number.isFinite(v) ? "No data" : v !== 0 && Math.abs(v) < 1e-3 ? v.toExponential(2) : Number(v.toPrecision(digits)).toLocaleString("en-US", { maximumSignificantDigits: digits }));
export const pct = (v: number | undefined) => (v === undefined ? "No data" : `${Math.round(v * 100)}%`);
export const human = (s: string) => { const t = s.replaceAll("_", " "); return t.charAt(0).toUpperCase() + t.slice(1); };
export const TIERS: Record<string, { label: string; help: string }> = {
  verified_literature: { label: "Verified literature", help: "A second person checked the value against the cited publication." },
  open_directory: { label: "Open directory", help: "Copied unchanged from a public dataset. We did not check it against the original tests." },
  digitized_curve: { label: "Digitised curve", help: "Read off a published figure, so it carries reading error." },
  computational_bulk: { label: "Computed in bulk", help: "Produced by simulation or a model, not measured." },
  synthetic_smoke_test: { label: "Synthetic test row", help: "Random numbers for load testing. Describes no real material." },
};
export const LICENSES: Record<string, { label: string; help: string }> = {
  stated: { label: "Licence stated", help: "The original publisher states this licence." },
  redistributor_only: { label: "Upstream unconfirmed", help: "The copy we read has a licence, but the original publisher's terms are not stated in it. Confirm before commercial reuse." },
  missing: { label: "Licence missing", help: "No licence could be established." },
};
export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
