import type { Study } from "@/lib/pubmed";
import { evidenceLabels, studyFields, type EvidenceAnalysis } from "@/lib/evidence";

const unavailable = <span className="italic text-muted-foreground">Unavailable in saved PubMed data</span>;
export function StudyComparison({ studies, analysis }: { studies: Study[]; analysis: EvidenceAnalysis | null }) {
  if (!studies.length) return <p className="mt-4 text-sm text-muted-foreground">Select a saved study to view its characteristics.</p>;
  const extracted = new Map(analysis?.studies.map((s) => [s.pmid, s]));
  const metadata: [string, (s: Study) => React.ReactNode][] = [
    ["Title", (s) => s.title], ["Authors", (s) => s.authors.join(", ") || unavailable], ["Publication year", (s) => s.year || unavailable], ["Journal", (s) => s.journalFull || s.journal || unavailable],
    ["DOI", (s) => s.doi ? <a className="break-all text-accent" href={`https://doi.org/${encodeURI(s.doi)}`} target="_blank" rel="noreferrer">{s.doi}</a> : unavailable],
    ["PubMed ID", (s) => <a className="text-accent" href={`https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/`} target="_blank" rel="noreferrer">{s.pmid}</a>],
    ["Full-text sources", (s) => <div className="space-y-1"><a className="block text-accent" href={`https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/#full-view-links`} target="_blank" rel="noreferrer">PubMed full-text links</a>{s.doi && <a className="block text-accent" href={`https://doi.org/${encodeURI(s.doi)}`} target="_blank" rel="noreferrer">Publisher via DOI</a>}<span className="block text-xs text-muted-foreground">Access and numerical tables are not guaranteed.</span></div>],
    ["Publication types", (s) => s.pubTypes.join(", ") || unavailable],
    ["Evidence setting", (s) => { const e = extracted.get(s.pmid); return e ? <div><span className="font-medium">{evidenceLabels[e.evidenceType]}</span>{e.evidenceQuote && <p className="mt-1 text-xs">“{e.evidenceQuote}”</p>}</div> : unavailable; }],
  ];
  return <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Side-by-side study characteristics"><table className="w-full min-w-[700px] table-fixed border-collapse text-sm"><caption className="mb-3 text-left text-xs text-muted-foreground">Reported PubMed metadata. Additional excerpts are AI-extracted from abstracts, not verified full-text data.</caption><thead><tr className="border-b"><th className="w-40 bg-muted p-3 text-left">Characteristic</th>{studies.map((s) => <th key={s.pmid} className="min-w-52 p-3 text-left">PMID {s.pmid}</th>)}</tr></thead><tbody>
    {metadata.map(([label, render]) => <tr key={label} className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">{label}</th>{studies.map((s) => <td key={s.pmid} className="break-words p-3 leading-relaxed">{render(s)}</td>)}</tr>)}
    {(Object.entries(studyFields) as [keyof typeof studyFields, string][]).map(([key, label]) => <tr key={key} className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">{label}</th>{studies.map((s) => <td key={s.pmid} className="break-words p-3 leading-relaxed">{extracted.get(s.pmid)?.[key] ? <><p>“{extracted.get(s.pmid)?.[key]}”</p><span className="mt-1 block text-xs text-accent">AI-extracted verbatim excerpt · PMID {s.pmid}</span></> : key === "objective" ? s.abstract.find((p) => /objective|purpose|aim|background/i.test(p.label))?.text || unavailable : key === "findings" ? s.abstract.find((p) => /^results$/i.test(p.label))?.text || unavailable : unavailable}</td>)}</tr>)}
    <tr className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">Original abstract</th>{studies.map((s) => <td key={s.pmid} className="p-3 leading-relaxed"><details><summary className="cursor-pointer text-accent">{s.abstract.length ? "View published abstract" : "No abstract available"}</summary>{s.abstract.map((a, i) => <p key={i} className="mt-2">{a.label && <strong>{a.label}: </strong>}{a.text}</p>)}</details></td>)}</tr>
  </tbody></table></div>;
}