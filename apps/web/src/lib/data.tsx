import type { MaterialRecord } from "@oma/schemas";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export interface Climate { id: string; name: string; ashrae_zone: string | null; latitude: number; longitude: number; monthly_temperature_c: number[]; monthly_relative_humidity: number[]; monthly_ghi_kwh_m2: number[]; locator: string; dataset: string }
export interface ElectricityFactor { region: string; reference_year: number; co2_g_per_mj: number; co2_kg_per_kwh: number; locator: string }
export interface PriceSeries { series: string; resource: string; start_year: number; indices: number[]; locator: string }
export interface AtlasData { materials: MaterialRecord[]; byId: Map<string, MaterialRecord>; climates: Climate[]; electricity: ElectricityFactor[] }

export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok || !res.headers.get("Content-Type")?.includes("json")) throw new Error(`${path} could not be loaded (status ${res.status}).`);
  return res.json() as Promise<T>;
}
const Ctx = createContext<AtlasData | null>(null);
export function useData(): AtlasData { const d = useContext(Ctx); if (!d) throw new Error("Data is not loaded"); return d; }

export function DataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AtlasData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.all([getJson<MaterialRecord[]>("/data/materials.json"), getJson<Climate[]>("/data/climates.json"), getJson<ElectricityFactor[]>("/data/electricity-factors.json")])
      .then(([materials, climates, electricity]) => { if (live) setData({ materials, byId: new Map(materials.map((m) => [m.id, m])), climates, electricity }); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [attempt]);
  if (error) return <div role="alert" className="sheet mx-auto mt-16 max-w-lg"><h2>The material data did not load</h2><p className="my-3">{error} Check your connection, then try again.</p><button className="btn-main" onClick={() => { setError(null); setAttempt(attempt + 1); }}>Try again</button></div>;
  if (!data) return <p className="p-10 text-muted" role="status">Loading material records…</p>;
  return <Ctx.Provider value={data}>{children}</Ctx.Provider>;
}
