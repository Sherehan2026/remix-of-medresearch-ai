import type { MetaResult } from "@/lib/meta-analysis";

export function forestStudyLabel(sourceId: string): string {
  return /^\\d+$/.test(sourceId) ? `PMID ${sourceId}` : sourceId;
}

export function ForestPlot({ result }: { result: MetaResult }) {
  const ratio = result.measure === "RR" || result.measure === "OR", toScale = (n: number) => ratio ? Math.log(n) : n;
  const all = [...result.included, { pmid: "Pooled", estimate: result.estimate, lower: result.lower, upper: result.upper, weight: 100 }];
  const values = all.flatMap((r) => [toScale(r.lower), toScale(r.upper)]), lo = Math.min(0, ...values), hi = Math.max(0, ...values), span = hi - lo || 1;
  const xmin = lo - span * .12, xmax = hi + span * .12, x = (v: number) => 155 + (toScale(v) - xmin) / (xmax - xmin) * 440;
  const height = 95 + all.length * 42;
  return <figure className="mt-5"><figcaption className="mb-2 font-semibold">Forest plot · Calculated {result.measure} and 95% CI</figcaption><div className="overflow-x-auto" role="region" aria-label="Forest plot" tabIndex={0}><svg viewBox={`0 0 820 ${height}`} className="min-w-[700px] w-full text-foreground" role="img" aria-label={`Forest plot of ${result.included.length} studies and pooled ${result.measure}`}>
    <text x="8" y="18" fill="currentColor" fontSize="12">Study</text><text x="620" y="18" fill="currentColor" fontSize="12">Estimate [95% CI]</text><line x1={x(ratio ? 1 : 0)} x2={x(ratio ? 1 : 0)} y1="26" y2={height - 35} stroke="var(--muted-foreground)" strokeDasharray="4 4" />
    {all.map((r, i) => { const y = 44 + i * 42, center = x(r.estimate); return <g key={r.pmid}><text x="8" y={y + 4} fill="currentColor" fontSize="12">{r.pmid === "Pooled" ? "Pooled" : forestStudyLabel(r.pmid)}</text><line x1={x(r.lower)} x2={x(r.upper)} y1={y} y2={y} stroke="var(--accent)" strokeWidth="2" />{r.pmid === "Pooled" ? <polygon points={`${x(r.lower)},${y} ${center},${y - 8} ${x(r.upper)},${y} ${center},${y + 8}`} fill="var(--primary)" /> : <rect x={center - Math.sqrt(r.weight) / 2} y={y - Math.sqrt(r.weight) / 2} width={Math.sqrt(r.weight)} height={Math.sqrt(r.weight)} fill="var(--accent)" />}<text x="620" y={y + 4} fill="currentColor" fontSize="12">{r.estimate.toFixed(3)} [{r.lower.toFixed(3)}, {r.upper.toFixed(3)}]</text></g>; })}
    {[xmin, (xmin + xmax) / 2, xmax].map((v, i) => { const value = ratio ? Math.exp(v) : v; return <text key={i} x={x(value)} y={height - 12} textAnchor="middle" fill="currentColor" fontSize="11">{value.toPrecision(3)}</text>; })}
  </svg></div><p className="mt-1 text-xs text-muted-foreground">{ratio ? "Logarithmic ratio axis; no-effect line at 1." : "Difference axis; no-effect line at 0."} Squares reflect study weights; diamond shows the pooled interval.</p></figure>;
}