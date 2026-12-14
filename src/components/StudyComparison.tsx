import { studyIdentifierLabel, verifiedStudyAbstractSourceUrl, verifiedStudyDoiUrl, verifiedStudyPrimarySourceUrl, type Study } from "@/lib/pubmed";
import { evidenceLabels, studyFields, type EvidenceAnalysis } from "@/lib/evidence";

export function getComparisonAbstractSourceUrl(study: Study): string {
  return verifiedStudyAbstractSourceUrl(study);
}

export function getComparisonAbstractAttributionLabel(study: Study): string {
  if (study.identityStatus === "unresolved" || !study.abstractSource) {
    return "Abstract text · source attribution unavailable";
  }
  const linkStatus = getComparisonAbstractSourceUrl(study) ? "source link verified" : "source link unavailable or unverified";
  return `Abstract text · ${study.abstractSource.provider} record ${study.abstractSource.identifier} · ${linkStatus}`;
}

export function getPublishedAbstractFallback(abstract: Study["abstract"], field: "objective" | "findings") {
  const sectionPattern = field === "objective" ? /^(objective|purpose|aim)$/i : /^results$/i;
  const section = abstract.find((paragraph) => sectionPattern.test(paragraph.label.trim()));
  return section?.text ? { label: section.label, text: section.text } : null;
}

const unavailable = <span className="italic text-muted-foreground">Unavailable in saved source metadata</span>;

export function getComparisonBibliographicValue(study: Study, field: "title" | "authors" | "year" | "journal" | "doi" | "pubTypes"): string {
  const conflicts = new Set(study.metadataConflicts ?? []);
  if (field === "title") return conflicts.has("title") ? "" : study.title;
  if (field === "authors") return conflicts.has("authors") ? "" : study.authors.join(", ");
  if (field === "year") return conflicts.has("year") ? "" : study.year;
  if (field === "journal") return conflicts.has("journal") || conflicts.has("journalFull") ? "" : study.journalFull || study.journal;
  if (field === "doi") return conflicts.has("doi") ? "" : study.doi;
  return conflicts.has("pubTypes") ? "" : study.pubTypes.join(", ");
}

export function StudyComparison({ studies, analysis }: { studies: Study[]; analysis: EvidenceAnalysis | null }) {
  if (!studies.length) return <p className="mt-4 text-sm text-muted-foreground">Select a saved study to view its characteristics.</p>;
  const extracted = new Map(analysis?.studies.map((s) => [s.pmid, s]));
  const metadata: [string, (s: Study) => React.ReactNode][] = [
    ["Title", (s) => getComparisonBibliographicValue(s, "title") || unavailable], ["Authors", (s) => getComparisonBibliographicValue(s, "authors") || unavailable], ["Publication year", (s) => getComparisonBibliographicValue(s, "year") || unavailable], ["Journal", (s) => getComparisonBibliographicValue(s, "journal") || unavailable],
    ["DOI", (s) => { const doi = getComparisonBibliographicValue(s, "doi"); const url = verifiedStudyDoiUrl(s); return doi && url ? <a className="break-all text-accent" href={url} target="_blank" rel="noreferrer">{doi}</a> : doi ? <span>{doi} · DOI unavailable or unverified</span> : unavailable; }],
    ["Source identifier", (s) => { const url = verifiedStudyPrimarySourceUrl(s); return url ? <a className="text-accent break-all" href={url} target="_blank" rel="noreferrer">{studyIdentifierLabel(s)}</a> : <span>{studyIdentifierLabel(s)} · link unavailable or unverified</span>; }],
    ["Abstract source record", (s) => s.abstract.length === 0 ? unavailable : s.abstractSource ? <div><span className="font-medium">{s.abstractSource.provider} · {s.abstractSource.identifierType.toUpperCase()}: </span>{getComparisonAbstractSourceUrl(s) ? <a className="break-all text-accent underline" href={getComparisonAbstractSourceUrl(s)} target="_blank" rel="noreferrer">{s.abstractSource.identifier}</a> : <span className="break-all">{s.abstractSource.identifier} · link unavailable or unverified</span>}</div> : <span className="text-amber-700 dark:text-amber-300">Attribution unavailable · verify the original source</span>],
    ["Full-text sources", (s) => { const abstractUrl = getComparisonAbstractSourceUrl(s); const doiUrl = verifiedStudyDoiUrl(s); const primaryUrl = verifiedStudyPrimarySourceUrl(s); const pubmedUrl = /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/$/.test(primaryUrl) ? `${primaryUrl}#full-view-links` : ""; return <div className="space-y-1">{pubmedUrl ? <a className="block text-accent" href={pubmedUrl} target="_blank" rel="noreferrer">PubMed full-text links</a> : abstractUrl ? <a className="block text-accent" href={abstractUrl} target="_blank" rel="noreferrer">Original indexed source</a> : <span className="text-muted-foreground">Original source link unavailable or unverified</span>}{doiUrl && <a className="block text-accent" href={doiUrl} target="_blank" rel="noreferrer">Publisher via DOI</a>}<span className="block text-xs text-muted-foreground">Access and numerical tables are not guaranteed.</span></div>; }],
    ["Publication types", (s) => getComparisonBibliographicValue(s, "pubTypes") || unavailable],
    ["Evidence setting", (s) => { const e = extracted.get(s.pmid); return e ? <div><span className="font-medium">{evidenceLabels[e.evidenceType]}</span><span className="mt-1 block text-xs text-accent">AI-generated evidence-setting classification · requires review</span>{e.evidenceQuote && <p className="mt-1 text-xs">“{e.evidenceQuote}”</p>}</div> : unavailable; }],
  ];
  return <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Side-by-side study characteristics"><table className="w-full min-w-[700px] table-fixed border-collapse text-sm"><caption className="mb-3 text-left text-xs text-muted-foreground">Reported source metadata. AI-extracted fields are distinguished from verbatim published abstract excerpts. No field represents verified full-text data.</caption><thead><tr className="border-b"><th className="w-40 bg-muted p-3 text-left">Characteristic</th>{studies.map((s) => <th key={s.pmid} className="min-w-52 p-3 text-left">{studyIdentifierLabel(s)}</th>)}</tr></thead><tbody>
    {metadata.map(([label, render]) => <tr key={label} className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">{label}</th>{studies.map((s) => <td key={s.pmid} className="break-words p-3 leading-relaxed">{render(s)}</td>)}</tr>)}
    {(Object.entries(studyFields) as [keyof typeof studyFields, string][]).map(([key, label]) => <tr key={key} className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">{label}</th>{studies.map((s) => <td key={s.pmid} className="break-words p-3 leading-relaxed">{extracted.get(s.pmid)?.[key] ? <><p>“{extracted.get(s.pmid)?.[key]}”</p><span className="mt-1 block text-xs text-accent">AI-extracted verbatim excerpt · {studyIdentifierLabel(s)}</span></> : key === "objective" || key === "findings" ? (() => { const excerpt = getPublishedAbstractFallback(s.abstract, key); return excerpt ? <><p>“{excerpt.text}”</p><span className="mt-1 block text-xs text-muted-foreground">{getComparisonAbstractAttributionLabel(s)} · {excerpt.label}</span></> : unavailable; })() : unavailable}</td>)}</tr>)}
    <tr className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">Original abstract</th>{studies.map((s) => <td key={s.pmid} className="p-3 leading-relaxed"><details><summary className="cursor-pointer text-accent">{s.abstract.length ? getComparisonAbstractAttributionLabel(s) : "No abstract available"}</summary>{s.abstract.map((a, i) => <p key={i} className="mt-2">{a.label && <strong>{a.label}: </strong>}{a.text}</p>)}</details></td>)}</tr>
  </tbody></table></div>;
}