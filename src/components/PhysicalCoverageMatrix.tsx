import type { PhysicalCoverageRow } from '../lib/physicalCoverage';
export function PhysicalCoverageMatrix({rows}:{rows:PhysicalCoverageRow[]}){
  return <section data-testid="physical-coverage-matrix" className="space-y-2">
    <h4>Engineering state coverage</h4><p>Source observations, deterministic geometry and illustrative overlays have different meanings. Unavailable domains are not zero-valued evidence.</p>
    <table className="w-full table-fixed text-left text-xs"><thead><tr><th className="w-1/4 p-1">Domain</th><th className="w-1/4 p-1">State / count</th><th className="p-1">Evidence and limitation</th></tr></thead><tbody>{rows.map(r=><tr key={r.domain} className="border-t border-white/10 align-top"><td className="p-1">{r.domain}</td><td className="p-1">{r.state}{r.count===null?'':` · ${r.count}`}</td><td className="p-1">{r.evidence}: {r.detail}</td></tr>)}</tbody></table>
  </section>;
}
