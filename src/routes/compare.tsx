import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useSaved } from "@/lib/library";
import { supabase } from "@/integrations/supabase/client";
import { getStudyBibliographicValue, studyIdentifierLabel } from "@/lib/pubmed";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { EvidenceAnalysis } from "@/components/EvidenceAnalysis";
import { StudyComparison } from "@/components/StudyComparison";
import { MetaAnalysisWorkbench } from "@/components/MetaAnalysisWorkbench";
import { retainAvailableComparisonSelections, toggleComparisonSelection, type EvidenceAnalysis as Analysis } from "@/lib/evidence";

export const Route = createFileRoute("/compare")({
  head: () => ({
    meta: [
      { title: "Compare Evidence — MedResearch AI" },
      { name: "description", content: "Compare source-linked studies from multiple research databases, verify extracted data and pool compatible numerical outcomes transparently." },
      { property: "og:title", content: "Compare Evidence — MedResearch AI" },
      { property: "og:description", content: "Compare source-linked research records, verify extracted data and pool compatible numerical outcomes transparently." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Compare,
});

function Compare() {
  const saved = useSaved();
  const [sel, setSel] = useState<string[]>([]);
  const [step, setStep] = useState<"characteristics" | "data" | "eligibility" | "results">("characteristics");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);

  // Clear account-scoped UI state at the auth event itself. Waiting only for the
  // saved-library update could retain selections if two accounts share a PMID.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        setSel([]);
        setAnalysis(null);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Also remove selections for studies deleted from the current saved library.
  useEffect(() => {
    const savedIds = saved.map((study) => study.pmid);
    setSel((current) => retainAvailableComparisonSelections(current, savedIds));
    setAnalysis(null);
  }, [saved]);

  const chosen = saved.filter((s) => sel.includes(s.pmid) && s.identityStatus !== "unresolved");
  const toggle = (id: string) => { setSel((c) => toggleComparisonSelection(c, id)); setAnalysis(null); };
  return (
    <div>
      <PageHeader title="Compare Evidence" sub="Source-linked study characteristics, reviewed numerical data and transparent evidence synthesis." />
      {saved.length === 0 ? (
        <p className="mt-6 rounded-lg border p-6 text-center text-sm text-muted-foreground">
          Save studies from <Link to="/search" className="font-medium text-accent">Search</Link> to compare them. AI analysis and statistical pooling require at least two.
        </p>
      ) : (
        <>
          <h2 className="text-lg font-semibold">1. Select studies <span className="ml-2 text-sm font-normal text-muted-foreground">{chosen.length} / 4</span></h2>
          <div className="mt-3 space-y-2">
            {saved.map((s) => (
              <label key={s.pmid} className="flex cursor-pointer gap-3 rounded-md border p-3 text-sm has-[:checked]:border-accent">
                <input type="checkbox" checked={sel.includes(s.pmid)} disabled={s.identityStatus === "unresolved" || (!sel.includes(s.pmid) && chosen.length >= 4)} onChange={() => toggle(s.pmid)} className="mt-1 shrink-0 accent-accent" />
                <span className="min-w-0 break-words"><span className="font-medium">{getStudyBibliographicValue(s, "title") || "Title withheld — source records disagree"}</span> <span className="text-muted-foreground">({getStudyBibliographicValue(s, "year") || "Year unavailable"}) · {studyIdentifierLabel(s)}</span>{s.identityStatus === "unresolved" && <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">Unresolved publication identity · excluded from evidence analysis and statistical pooling</span>}</span>
              </label>
            ))}
          </div>
          {chosen.length === 4 && <p className="mt-2 text-xs text-muted-foreground">Four selected. Deselect one to include another study.</p>}
          <nav className="mt-6 flex flex-wrap gap-2 border-b pb-3" aria-label="Evidence workflow">{([["characteristics", "2. Characteristics"], ["data", "3. Evidence data"], ["eligibility", "4. Eligibility"], ["results", "5. Results"]] as const).map(([key, label]) => <Button key={key} variant={step === key ? "default" : "outline"} aria-pressed={step === key} onClick={() => setStep(key)}>{label}</Button>)}</nav>
          <div hidden={step !== "characteristics"}><EvidenceAnalysis studies={chosen} onAnalysis={setAnalysis} /><StudyComparison studies={chosen} analysis={analysis} /></div>
          <div hidden={step === "characteristics"}><MetaAnalysisWorkbench studies={chosen} step={step === "characteristics" ? "data" : step} onStep={setStep} active={step !== "characteristics"} /></div>
        </>
      )}
    </div>
  );
}
