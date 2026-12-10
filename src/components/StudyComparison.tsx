import { studyIdentifierLabel, verifiedSourceRecordUrl, verifiedStudyDoiUrl, verifiedStudyPrimarySourceUrl, type Study } from "@/lib/pubmed";
import { evidenceLabels, studyFields, type EvidenceAnalysis } from "@/lib/evidence";

export function hasLinkedAbstractSource(study: Study): boolean {
  if (!study.abstract.some((paragraph) => paragraph.text.trim()) || !study.abstractSource || !verifiedSourceRecordUrl(study.abstractSource)) return false;
  return Boolean(study.sourceReferences?.some((reference) =>
    reference.provider === study.abstractSource?.provider
    && reference.identifierType === study.abstractSource?.identifierType
    && reference.identifier === study.abstractSource?.identifier
    && reference.recordUrl === study.abstractSource?.recordUrl
  ));
}

export function getPublishedAbstractFallback(abstract: Study["abstract"], field: "objective" | "findings") {
  const sectionPattern = field === "objective" ? /^(objective|purpose|aim)$/i : /^results$/i;
  const section = abstract.find((paragraph) => sectionPattern.test(paragraph.label.trim()));
  return section?.text ? { label: section.label, text: section.text } : null;
}

const unavailable = <span className="italic text-muted-foreground">Unavailable in saved source metadata</span>;
export function StudyComparison({ studies, analysis }: { studies: Study[]; analysis: EvidenceAnalysis | null }) {
  if (!studies.length) return <p className="mt-4 text-sm text-muted-foreground">Select a saved study to view its characteristics.</p>;
  const extracted = new Map(analysis?.studies.map((s) => [s.pmid, s]));
  const metadata: [string, (s: Study) => React.ReactNode][] = [
    ["Title", (s) => s.title], ["Authors", (s) => s.authors.join(", ") || unavailable], ["Publication year", (s) => s.year || unavailable], ["Journal", (s) => s.journalFull || s.journal || unavailable],
    ["DOI", (s) => { const url = verifiedStudyDoiUrl(s); return url ? <a className="break-all text-accent" href={url} target="_blank" rel="noreferrer">{s.doi}</a> : s.doi ? <span>{s.doi} · DOI unavailable or unverified</span> : unavailable; }],
    ["Source identifier", (s) => { const url = verifiedStudyPrimarySourceUrl(s); return url ? <a className="text-accent break-all" href={url} target="_blank" rel="noreferrer">{studyIdentifierLabel(s)}</a> : <span>{studyIdentifierLabel(s)} · link unavailable or unverified</span>; }],
    ["Abstract source record", (s) => s.abstract.length === 0 ? unavailable : s.abstractSource ? <div><span className="font-medium">{s.abstractSource.provider} · {s.abstractSource.identifierType.toUpperCase()}: </span>{verifiedSourceRecordUrl(s.abstractSource) ? <a className="break-all text-accent underline" href={verifiedSourceRecordUrl(s.abstractSource)} target="_blank" rel="noreferrer">{s.abstractSource.identifier}</a> : <span className="break-all">{s.abstractSource.identifier} · link unavailable or unverified</span>}</div> : <span className="text-amber-700 dark:text-amber-300">Attribution unavailable · verify the original source</span>],
    ["Full-text sources", (s) => { const abstractUrl = verifiedSourceRecordUrl(s.abstractSource); const doiUrl = verifiedStudyDoiUrl(s); const primaryUrl = verifiedStudyPrimarySourceUrl(s); const pubmedUrl = /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/$/.test(primaryUrl) ? `${primaryUrl}#full-view-links` : ""; return <div className="space-y-1">{pubmedUrl ? <a className="block text-accent" href={pubmedUrl} target="_blank" rel="noreferrer">PubMed full-text links</a> : abstractUrl ? <a className="block text-accent" href={abstractUrl} target="_blank" rel="noreferrer">Original indexed source</a> : <span className="text-muted-foreground">Original source link unavailable or unverified</span>}{doiUrl && <a className="block text-accent" href={doiUrl} target="_blank" rel="noreferrer">Publisher via DOI</a>}<span className="block text-xs text-muted-foreground">Access and numerical tables are not guaranteed.</span></div>; }],
    ["Publication types", (s) => s.pubTypes.join(", ") || unavailable],
    ["Evidence setting", (s) => { const e = extracted.get(s.pmid); return e ? <div><span className="font-medium">{evidenceLabels[e.evidenceType]}</span><span className="mt-1 block text-xs text-accent">AI-generated evidence-setting classification · requires review</span>{e.evidenceQuote && <p className="mt-1 text-xs">“{e.evidenceQuote}”</p>}</div> : unavailable; }],
  ];
  return <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Side-by-side study characteristics"><table className="w-full min-w-[700px] table-fixed border-collapse text-sm"><caption className="mb-3 text-left text-xs text-muted-foreground">Reported source metadata. AI-extracted fields are distinguished from saved abstract text linked to a provider record; a link does not independently verify the stored text. No field represents verified full-text data.</caption><thead><tr className="border-b"><th className="w-40 bg-muted p-3 text-left">Characteristic</th>{studies.map((s) => <th key={s.pmid} className="min-w-52 p-3 text-left">{studyIdentifierLabel(s)}</th>)}</tr></thead><tbody>
    {metadata.map(([label, render]) => <tr key={label} className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">{label}</th>{studies.map((s) => <td key={s.pmid} className="break-words p-3 leading-relaxed">{render(s)}</td>)}</tr>)}
    {(Object.entries(studyFields) as [keyof typeof studyFields, string][]).map(([key, label]) => <tr key={key} className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">{label}</th>{studies.map((s) => <td key={s.pmid} className="break-words p-3 leading-relaxed">{extracted.get(s.pmid)?.[key] ? <><p>“{extracted.get(s.pmid)?.[key]}”</p><span className="mt-1 block text-xs text-accent">AI-extracted verbatim excerpt · {studyIdentifierLabel(s)}</span></> : (key === "objective" || key === "findings") && hasLinkedAbstractSource(s) ? (() => { const excerpt = getPublishedAbstractFallback(s.abstract, key); return excerpt ? <><p>“{excerpt.text}”</p><span className="mt-1 block text-xs text-muted-foreground">Source-linked abstract excerpt · {excerpt.label}</span></> : unavailable; })() : unavailable}</td>)}</tr>)}
    <tr className="border-b align-top"><th className="bg-muted p-3 text-left font-medium">Abstract text</th>{studies.map((s) => { const verifiedAbstract = hasLinkedAbstractSource(s); return <td key={s.pmid} className="p-3 leading-relaxed">{s.abstract.length ? <><details><summary className="cursor-pointer text-accent">{verifiedAbstract ? "View source-linked abstract" : "View saved text · source link not established"}</summary>{s.abstract.map((a, i) => <p key={i} className="mt-2">{a.label && <strong>{a.label}: </strong>}{a.text}</p>)}</details>{!verifiedAbstract && <p role="note" className="mt-2 text-xs text-amber-700 dark:text-amber-300">A matching source link is not proof that the original record was re-fetched. Check the linked record before treating this saved text as published evidence.</p>}</> : <span className="text-muted-foreground">No abstract available</span>}</td>; })}</tr>
  </tbody></table></div>;
}