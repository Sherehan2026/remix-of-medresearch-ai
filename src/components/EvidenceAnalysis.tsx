import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { analyzeEvidence } from "@/lib/evidence.functions";
import { evidenceInputSchema, toEvidenceStudy, type EvidenceAnalysis as Analysis, type EvidenceInterpretation } from "@/lib/evidence";
import { buildDoiResolverUrl, studyIdentifierLabel, verifiedSourceRecordUrl, type Study } from "@/lib/pubmed";

export function isCurrentEvidenceRequest(requestSignature: string, currentSignature: string, aborted: boolean): boolean {
  return !aborted && requestSignature === currentSignature;
}

function safeEvidenceSourceUrl(study: Study | undefined, pmid: string): string {
  // Never open a client-stored sourceUrl directly. Construct canonical PubMed/DOI
  // links from validated identifiers, or require a provider-allowlisted record URL.
  if (/^\d+$/.test(pmid)) return `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
  if (study?.doi && study.identityStatus !== "unresolved") return buildDoiResolverUrl(study.doi);
  return verifiedSourceRecordUrl(study?.abstractSource);
}

export function InterpretationList({ title, items, empty, studies }: { title: string; items: EvidenceInterpretation[]; empty: string; studies: Study[] }) {
  return <section className="mt-5"><h3 className="text-lg font-semibold">{title}</h3>{items.length ? <ul className="mt-2 space-y-4">{items.map((item, i) => <li key={i} className="border-l-2 border-accent pl-3"><p className="text-sm leading-relaxed">{item.text}</p><details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer text-accent">Supporting source excerpts ({item.sources.length})</summary>{item.sources.map((source, j) => { const study = studies.find((candidate) => candidate.pmid === source.pmid); const href = safeEvidenceSourceUrl(study, source.pmid); const label = study ? studyIdentifierLabel(study) : /^\d+$/.test(source.pmid) ? `PMID ${source.pmid}` : source.pmid; return <div key={j} className="mt-2">{href ? <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent">{label} · Original source</a> : <span className="font-medium">{label} · Source link unavailable</span>}<blockquote className="mt-1">“{source.quote}”</blockquote></div>; })}</details></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">{empty}</p>}</section>;
}

export function EvidenceAnalysis({ studies, onAnalysis }: { studies: Study[]; onAnalysis: (analysis: Analysis | null) => void }) {
  const analyze = useServerFn(analyzeEvidence);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const signature = JSON.stringify(studies.map(toEvidenceStudy));
  const signatureRef = useRef(signature);
  signatureRef.current = signature;
  const callback = useRef(onAnalysis);
  callback.current = onAnalysis;
  useEffect(() => {
    controller.current?.abort(); controller.current = null;
    setLoading(false); setAnalysis(null); callback.current(null);
    setError((previous) => blocked ? previous : "");
    return () => { controller.current?.abort(); };
  }, [signature, blocked]);

  async function submit() {
    const parsed = evidenceInputSchema.safeParse({ studies: studies.map(toEvidenceStudy) });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Select 2–4 studies."); return; }
    controller.current?.abort();
    const abort = new AbortController();
    const requestSignature = signatureRef.current;
    controller.current = abort;
    setLoading(true); setError(""); setAnalysis(null); callback.current(null);
    try {
      const result = await analyze({ data: parsed.data, signal: abort.signal });
      if (!isCurrentEvidenceRequest(requestSignature, signatureRef.current, abort.signal.aborted)) return;
      if (result.ok) { setAnalysis(result.analysis); callback.current(result.analysis); }
      else { setError(result.message); setBlocked([401, 402, 403, 404].includes(result.status)); }
    } catch (cause) { if (isCurrentEvidenceRequest(requestSignature, signatureRef.current, abort.signal.aborted)) setError(cause instanceof Error ? cause.message : "AI analysis is unavailable. Original study data remain available."); }
    finally { if (controller.current === abort) { controller.current = null; setLoading(false); } }
  }
  return <section className="mt-6 border-t pt-5" aria-labelledby="evidence-ai-title">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="evidence-ai-title" className="flex items-center gap-2 text-xl font-semibold"><Sparkles className="h-5 w-5 text-accent" /> AI Evidence Analysis</h2><div className="flex gap-2"><Button onClick={submit} disabled={studies.length < 2 || loading || blocked}>{loading ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Sparkles />}{loading ? "Analyzing…" : "Analyze selected studies"}</Button>{loading && <Button variant="outline" onClick={() => { controller.current?.abort(); controller.current = null; setLoading(false); setError("Analysis stopped. Saved studies are unchanged."); }}><Square />Stop</Button>}</div></div>
    <p className="mt-2 text-sm text-muted-foreground">AI-assisted abstract extraction and interpretation · not new evidence or clinical advice. Verify excerpts and interpretations against the original publication. No automatic numerical pooling.</p>
    <p className="mt-1 text-xs text-muted-foreground">A matching quotation confirms that the cited words occur in the retrieved abstract; it does not independently prove that an AI-generated interpretation is logically established by those words. Treat interpretations as hypotheses for human review.</p>
    {studies.length < 2 && <p className="mt-3 text-sm text-muted-foreground">Select 2–4 saved studies for AI analysis.</p>}
    {error && <p role="alert" className="mt-3 rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
    {loading && <p role="status" className="mt-3 text-sm text-muted-foreground">Analyzing the selected abstracts and checking source excerpts…</p>}
    {analysis && <div className="mt-5" aria-label="AI evidence interpretation"><p className="font-medium text-accent">AI-generated interpretation · Requires verification</p><InterpretationList title="Agreements" items={analysis.agreements} empty="No defensible agreement could be established from these records." studies={studies} /><InterpretationList title="Disagreements / comparability" items={analysis.disagreements} empty="No supported contradictory findings identified. Different designs or outcomes may prevent direct comparison." studies={studies} /><InterpretationList title="Limitations and evidence setting" items={analysis.limitations} empty="Study limitations cannot be adequately assessed from the available records; review the full text." studies={studies} /><InterpretationList title="Cautious clinical implications" items={analysis.clinicalImplications} empty="Clinical implications are unavailable from these records. No recommendations are supported." studies={studies} /><p className="mt-4 text-xs text-muted-foreground">In vitro and animal findings do not establish human clinical benefit or safety. Abstracts do not replace full-text critical appraisal.</p></div>}
  </section>;
}