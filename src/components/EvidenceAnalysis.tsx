import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { analyzeEvidence } from "@/lib/evidence.functions";
import { evidenceInputSchema, toEvidenceStudy, type EvidenceAnalysis as Analysis, type EvidenceInterpretation, type EvidenceLimitation } from "@/lib/evidence";
import { studyIdentifierLabel, verifiedStudyPrimarySourceUrl, type Study } from "@/lib/pubmed";

export function isCurrentEvidenceRequest(requestSignature: string, currentSignature: string, aborted: boolean): boolean {
  return !aborted && requestSignature === currentSignature;
}

/** Include editorial and identity-conflict state so an old interpretation is
 * hidden immediately when a selected record's publication status changes.
 */
export function evidenceSelectionSignature(studies: Study[]): string {
  return JSON.stringify(studies.map((study) => ({
    evidence: toEvidenceStudy(study),
    editorialStatusChecked: study.editorialStatusChecked === true,
    editorialFlags: [...(study.editorialFlags ?? [])].sort(),
    editorialRelations: [...(study.editorialRelations ?? [])]
      .map((relation) => ({ type: relation.type, relatedPmid: relation.relatedPmid ?? "", sourceText: relation.sourceText ?? "" }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    metadataConflicts: [...(study.metadataConflicts ?? [])].sort(),
  })));
}

export function hasOnlyPubMedEvidenceIdentifiers(studies: Pick<Study, "pmid" | "sourceReferences" | "identityStatus">[]): boolean {
  if (studies.length < 2 || studies.length > 4) return false;
  return studies.every((study) => study.identityStatus !== "unresolved"
    && /^[1-9]\d*$/.test(study.pmid)
    && (study.sourceReferences ?? []).some((reference) =>
      reference.provider === "PubMed"
      && reference.identifierType === "pmid"
      && reference.identifier.trim() === study.pmid
    ));
}

function safeEvidenceSourceUrl(study: Study | undefined, pmid: string): string {
  if (!study || study.pmid !== pmid) return "";
  return verifiedStudyPrimarySourceUrl(study);
}

export function InterpretationList({ title, items, empty, studies }: { title: string; items: EvidenceInterpretation[]; empty: string; studies: Study[] }) {
  return <section className="mt-5"><h3 className="text-lg font-semibold">{title}</h3>{items.length ? <ul className="mt-2 space-y-4">{items.map((item, i) => <li key={i} className="border-l-2 border-accent pl-3"><p className="text-sm leading-relaxed">{item.text}</p><details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer text-accent">Supporting source excerpts ({item.sources.length})</summary>{item.sources.map((source, j) => { const study = studies.find((candidate) => candidate.pmid === source.pmid); const href = safeEvidenceSourceUrl(study, source.pmid); const label = study ? studyIdentifierLabel(study) : /^\d+$/.test(source.pmid) ? `PMID ${source.pmid}` : source.pmid; return <div key={j} className="mt-2">{href ? <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent">{label} · Original source</a> : <span className="font-medium">{label} · Source link unavailable</span>}<blockquote className="mt-1">“{source.quote}”</blockquote></div>; })}</details></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">{empty}</p>}</section>;
}


export function LimitationList({ items, empty, studies }: { items: EvidenceLimitation[]; empty: string; studies: Study[] }) {
  // ai_appraisal remains in the shared schema for compatibility, but the validator rejects it.
  const labels = {
    reported: "Reported by authors · abstract quotation",
    not_reported_in_abstract: "Not reported in the abstract · absence of information",
  } as const;
  return <section className="mt-5"><h3 className="text-lg font-semibold">Limitations and evidence gaps</h3>{items.length ? <ul className="mt-2 space-y-4">{items.map((item, i) => <li key={i} className="border-l-2 border-accent pl-3"><p className="text-xs font-medium text-accent">{item.kind === "ai_appraisal" ? "Unavailable · rejected by evidence verification" : labels[item.kind]}</p><p className="mt-1 text-sm leading-relaxed">{item.text}</p><details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer text-accent">Study source records ({item.sources.length})</summary>{item.sources.map((source, j) => { const study = studies.find((candidate) => candidate.pmid === source.pmid); const href = safeEvidenceSourceUrl(study, source.pmid); const label = study ? studyIdentifierLabel(study) : `PMID ${source.pmid}`; return <div key={j} className="mt-2">{href ? <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent">{label} · Original source</a> : <span className="font-medium">{label} · Source link unavailable</span>}{source.quote && <blockquote className="mt-1">“{source.quote}”</blockquote>}</div>; })}</details></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">{empty}</p>}</section>;
}

export function EvidenceAnalysis({ studies, onAnalysis }: { studies: Study[]; onAnalysis: (analysis: Analysis | null) => void }) {
  const analyze = useServerFn(analyzeEvidence);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysisSignature, setAnalysisSignature] = useState("");
  const signature = evidenceSelectionSignature(studies);
  const visibleAnalysis = analysisSignature === signature ? analysis : null;
  const eligiblePubMedSelection = hasOnlyPubMedEvidenceIdentifiers(studies);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const signatureRef = useRef(signature);
  signatureRef.current = signature;
  const callback = useRef(onAnalysis);
  callback.current = onAnalysis;
  useEffect(() => {
    controller.current?.abort(); controller.current = null;
    setLoading(false); setAnalysis(null); setAnalysisSignature(""); callback.current(null);
    setError("");
    return () => { controller.current?.abort(); };
  }, [signature]);

  async function submit() {
    const parsed = evidenceInputSchema.safeParse({ studies: studies.map(toEvidenceStudy) });
    if (!eligiblePubMedSelection) { setError("Select studies with verified matching PubMed PMID provenance before running AI evidence analysis."); return; }
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Select 2–4 studies."); return; }
    controller.current?.abort();
    const abort = new AbortController();
    const requestSignature = signatureRef.current;
    controller.current = abort;
    setLoading(true); setError(""); setAnalysis(null); setAnalysisSignature(""); callback.current(null);
    try {
      const result = await analyze({ data: parsed.data, signal: abort.signal });
      if (!isCurrentEvidenceRequest(requestSignature, signatureRef.current, abort.signal.aborted)) return;
      if (result.ok) { setAnalysis(result.analysis); setAnalysisSignature(requestSignature); callback.current(result.analysis); }
      else { setError(result.message); }
    } catch (cause) { if (isCurrentEvidenceRequest(requestSignature, signatureRef.current, abort.signal.aborted)) setError(cause instanceof Error ? cause.message : "AI analysis is unavailable. Original study data remain available."); }
    finally { if (controller.current === abort) { controller.current = null; setLoading(false); } }
  }
  return <section className="mt-6 border-t pt-5" aria-labelledby="evidence-ai-title">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="evidence-ai-title" className="flex items-center gap-2 text-xl font-semibold"><Sparkles className="h-5 w-5 text-accent" /> AI Evidence Analysis</h2><div className="flex gap-2"><Button onClick={submit} disabled={studies.length < 2 || studies.length > 4 || !eligiblePubMedSelection || loading}>{loading ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Sparkles />}{loading ? "Analyzing…" : "Analyze selected studies"}</Button>{loading && <Button variant="outline" onClick={() => { controller.current?.abort(); controller.current = null; setLoading(false); setError("Analysis stopped. Saved studies are unchanged."); }}><Square />Stop</Button>}</div></div>
    <p className="mt-2 text-sm text-muted-foreground">AI-assisted abstract extraction and interpretation · not new evidence or clinical advice. Verify excerpts and interpretations against the original publication. No automatic numerical pooling.</p>
    {!hasOnlyPubMedEvidenceIdentifiers(studies) && <p role="note" className="mt-2 rounded-md border border-amber-500/30 p-3 text-sm text-muted-foreground">AI evidence analysis currently requires a numeric PMID with an exact matching PubMed source reference so each selected publication can be independently re-fetched and verified. Records identified only by DOI, PMCID, OpenAlex or Europe PMC remain available for source review and comparison, but cannot currently be included in this AI analysis.</p>}
    <p className="mt-1 text-xs text-muted-foreground">A matching quotation confirms that the cited words occur in the retrieved abstract; it does not independently prove that an AI-generated interpretation is logically established by those words. Treat interpretations as hypotheses for human review.</p>
    {studies.length < 2 && <p className="mt-3 text-sm text-muted-foreground">Select 2–4 saved studies for AI analysis.</p>}
    {error && <p role="alert" className="mt-3 rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
    {loading && <p role="status" className="mt-3 text-sm text-muted-foreground">Analyzing the selected abstracts and checking source excerpts…</p>}
    {visibleAnalysis && <div className="mt-5" aria-label="AI evidence interpretation"><p className="font-medium text-accent">AI-generated interpretation · Requires verification</p><InterpretationList title="Agreements" items={visibleAnalysis.agreements} empty="No defensible agreement could be established from these records." studies={studies} /><InterpretationList title="Disagreements / comparability" items={visibleAnalysis.disagreements} empty="Contradictory findings are withheld until claim-level comparison can be verified reliably." studies={studies} /><LimitationList items={visibleAnalysis.limitations} empty="No limitation or evidence-gap note could be verified from these abstracts. Review full texts." studies={studies} /><InterpretationList title="Source statements relevant to clinical context" items={visibleAnalysis.clinicalImplications} empty="No directly quoted source statement relevant to clinical context was verified. No recommendations are provided." studies={studies} /><p className="mt-4 text-xs text-muted-foreground">In vitro and animal findings do not establish human clinical benefit or safety. Abstracts do not replace full-text critical appraisal.</p></div>}
  </section>;
}