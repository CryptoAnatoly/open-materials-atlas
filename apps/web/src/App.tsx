import { Component, lazy, Suspense, useEffect, type ReactNode } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router";
import { DataProvider } from "./lib/data.tsx";
import { StudyProvider } from "./lib/study.tsx";
import { PageHead } from "./ui/kit.tsx";

const Home = lazy(() => import("./pages/Home.tsx")), Explore = lazy(() => import("./pages/Explore.tsx")), Simulate = lazy(() => import("./pages/Simulate.tsx")), TradeOffs = lazy(() => import("./pages/TradeOffs.tsx")), Roles = lazy(() => import("./pages/Roles.tsx")), DataHub = lazy(() => import("./pages/DataHub.tsx"));
const NAV = [["/explore", "Materials"], ["/simulate", "Simulators"], ["/trade-offs", "Trade-offs"], ["/for/students", "Workflows"], ["/data-sources", "Data and licences"]] as const;

class Boundary extends Component<{ children: ReactNode; path: string }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidUpdate(prev: { path: string }) { if (prev.path !== this.props.path && this.state.error) this.setState({ error: undefined }); }
  render() { return this.state.error ? <div role="alert" className="sheet max-w-xl"><h2>This page stopped working</h2><p className="my-3">{this.state.error.message}</p><button className="btn-main" onClick={() => location.reload()}>Reload the page</button></div> : this.props.children; }
}
export function App() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return <>
    <a href="#main" className="btn-main sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50">Skip to content</a>
    <header className="no-print border-b border-line bg-sheet"><div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-1 px-4 py-2 sm:px-6"><Link to="/" className="flex items-center gap-2 py-1 text-lg font-bold" style={{ fontStretch: "82%" }}><img src="/icon.svg" alt="" width="24" height="24" />Open Materials Atlas</Link>
      <nav aria-label="Main" className="flex flex-wrap gap-x-5">{NAV.map(([to, label]) => { const active = to.startsWith("/for") ? pathname.startsWith("/for") : pathname.startsWith(to); return <NavLink key={to} to={to} aria-current={active ? "page" : undefined} className={`border-b-2 py-2 text-sm font-medium ${active ? "border-petrol" : "border-transparent hover:border-line"}`}>{label}</NavLink>; })}</nav></div></header>
    <main id="main" className="mx-auto max-w-7xl px-4 py-8 sm:px-6"><Boundary path={pathname}><DataProvider><StudyProvider><Suspense fallback={<p className="text-muted" role="status">Loading…</p>}><Routes>
      <Route index element={<Home />} /><Route path="explore" element={<Explore />} /><Route path="simulate" element={<Simulate />} /><Route path="trade-offs" element={<TradeOffs />} /><Route path="for/:role" element={<Roles />} /><Route path="data-sources" element={<DataHub />} />
      <Route path="*" element={<><PageHead title="Page not found">Nothing is published at this address.</PageHead><Link className="btn-main" to="/">Go to the start page</Link></>} />
    </Routes></Suspense></StudyProvider></DataProvider></Boundary></main>
    <footer className="mx-auto max-w-7xl px-4 pb-10 text-sm text-muted sm:px-6"><p className="max-w-3xl border-t border-line pt-4">Screening results for learning and early comparison. They do not replace a verified EPD, a code-compliance calculation or a qualified engineer. Code is Apache-2.0; <Link className="link" to="/data-sources">data keeps its own licences</Link>.</p></footer>
  </>;
}
