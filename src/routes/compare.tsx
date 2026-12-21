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
import { clearGuestComparison, useGuestComparison } from "@/lib/guest-comparison";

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
  const guestSelected = useGuestComparison();
  const availableStudies = [...saved, ...guestSelected.filter((study) => !saved.some((item) => item.pmid === study.pmid))];
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [step, setStep] = useState<"characteristics" | "data" | "eligibility" | "results">("characteristics");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);

  // Clear account-scoped UI state at the auth event itself. Waiting only for the
  // saved-library update could retain selections if two accounts share a PMID.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        clearGuestComparison();
        setIsAuthenticated(Boolean(session?.user && session.user.is_anonymous !== true));
        setSel([]);
        setAnalysis(null);
      }
    });
    void supabase.auth.getUser().then(({ data: auth }) => setIsAuthenticated(Boolean(auth.user && auth.user.is_anonymous !== true))).catch(() => setIsAuthenticated(false));
    return () => data.subscription.unsubscribe();
  }, []);

  // Also remove selections for studies deleted from the current saved library.
  useEffect(() => {
    const availableIds = availableStudies.map((study) => study.pmid);
    setSel((current) => retainAvailableComparisonSelections(current, availableIds));
    setAnalysis(null);
  }, [saved, guestSelected]);

  const chosen = availableStudies.filter((s) => sel.includes(s.pmid) && s.identityStatus !== "unresolved");
  const toggle = (id: string) => { setSel((c) => toggleComparisonSelection(c, id)); setAnalysis(null); };
  return (
    <div>
      <PageHeader title="Compare Evidence" sub="Source-linked study characteristics, reviewed numerical data and transparent evidence synthesis." />
      {availableStudies.length === 0 ? (
        <p className="mt-6 rounded-lg border p-6 text-center text-sm text-muted-foreground">
          Add studies from <Link to="/search" className="font-medium text-accent">Search</Link> using “Add to temporary comparison”. Guest selections stay in memory for this tab only. Sign in to access saved studies, AI analysis and statistical pooling.
        </p>
      ) : (
        <>
          <h2 className="text-lg font-semibold">1. Select studies <span className="ml-2 text-sm font-normal text-muted-foreground">{chosen.length} / 4</span></h2>
          <div className="mt-3 space-y-2">
            {availableStudies.map((s) => (
              <label key={s.pmid} className="flex cursor-pointer gap-3 rounded-md border p-3 text-sm has-[:checked]:border-accent">
                <input type="checkbox" checked={sel.includes(s.pmid)} disabled={s.identityStatus === "unresolved" || (!sel.includes(s.pmid) && chosen.length >= 4)} onChange={() => toggle(s.pmid)} className="mt-1 shrink-0 accent-accent" />
                <span className="min-w-0 break-words"><span className="font-medium">{getStudyBibliographicValue(s, "title") || "Title withheld — source records disagree"}</span> <span className="text-muted-foreground">({getStudyBibliographicValue(s, "year") || "Year unavailable"}) · {studyIdentifierLabel(s)}</span>{s.identityStatus === "unresolved" && <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">Unresolved publication identity · excluded from evidence analysis and statistical pooling</span>}</span>
              </label>
            ))}
          </div>
          {chosen.length === 4 && <p className="mt-2 text-xs text-muted-foreground">Four selected. Deselect one to include another study.</p>}
          {isAuthenticated ? <nav className="mt-6 flex flex-wrap gap-2 border-b pb-3" aria-label="Evidence workflow">{([["characteristics", "2. Characteristics"], ["data", "3. Evidence data"], ["eligibility", "4. Eligibility"], ["results", "5. Results"]] as const).map(([key, label]) => <Button key={key} variant={step === key ? "default" : "outline"} aria-pressed={step === key} onClick={() => setStep(key)}>{label}</Button>)}</nav> : <p className="mt-4 rounded-md border p-3 text-sm text-muted-foreground">Guest comparison is a temporary, source-linked side-by-side view. AI interpretation and statistical pooling remain account-only and are not called for guests.</p>}
          <div hidden={step !== "characteristics"}><>{isAuthenticated && <EvidenceAnalysis studies={chosen} onAnalysis={setAnalysis} />}<StudyComparison studies={chosen} analysis={isAuthenticated ? analysis : null} /></></div>
          {isAuthenticated && <div hidden={step === "characteristics"}><MetaAnalysisWorkbench studies={chosen} step={step === "characteristics" ? "data" : step} onStep={setStep} active={step !== "characteristics"} /></div>}
        </>
      )}
    </div>
  );
}
