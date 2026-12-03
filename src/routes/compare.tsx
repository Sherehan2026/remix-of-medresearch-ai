import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useSaved } from "@/lib/library";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { EvidenceAnalysis } from "@/components/EvidenceAnalysis";
import { StudyComparison } from "@/components/StudyComparison";
import { MetaAnalysisWorkbench } from "@/components/MetaAnalysisWorkbench";
import { toggleComparisonSelection, type EvidenceAnalysis as Analysis } from "@/lib/evidence";

export const Route = createFileRoute("/compare")({
  head: () => ({ meta: [
    { title: "Compare Evidence — MedResearch AI" },
    { name: "description", content: "Compare source-linked PubMed studies, verify extracted data and pool compatible numerical outcomes transparently." },
    { property: "og:title", content: "Compare Evidence — MedResearch AI" },
    { property: "og:description", content: "Compare source-linked PubMed studies, verify extracted data and pool compatible numerical outcomes transparently." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: Compare,
});
function Compare() {
  const saved = useSaved();
  const comparable = saved.filter((study) => Boolean(study.pmid));
  const unsupported = saved.length - comparable.length;
  const [sel, setSel] = useState<string[]>([]);
  const [step, setStep] = useState<"characteristics" | "data" | "eligibility" | "results">("characteristics");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const chosen = comparable.filter((study) => sel.includes(study.pmid));
  const toggle = (id: string) => { setSel((current) => toggleComparisonSelection(current, id)); setAnalysis(null); };
  return <div>
    <PageHeader title="Compare Evidence" sub="Source-linked study characteristics, reviewed numerical data and transparent evidence synthesis." />
    {saved.length === 0 ? <p className="mt-6 rounded-lg border p-6 text-center text-sm text-muted-foreground">Save studies from <Link to="/search" className="font-medium text-accent">Search</Link> to compare them. AI analysis and statistical pooling require at least two.</p> : <>
      {unsupported > 0 && <p className="mb-4 rounded-md border p-3 text-sm text-muted-foreground">{unsupported} saved record(s) do not have a PubMed ID. They remain saved and available in Saved References, but this PubMed-based comparison and AI evidence workflow cannot process them yet.</p>}
      <h2 className="text-lg font-semibold">1. Select studies <span className="ml-2 text-sm font-normal text-muted-foreground">{chosen.length} / 4</span></h2>
      <div className="mt-3 space-y-2">{saved.map((study) => {
        const eligible = Boolean(study.pmid);
        return <label key={study.pmid || study.doi || study.sourceId} className="flex cursor-pointer gap-3 rounded-md border p-3 text-sm has-[:checked]:border-accent">
          <input type="checkbox" checked={eligible && sel.includes(study.pmid)} disabled={!eligible || (!sel.includes(study.pmid) && chosen.length >= 4)} onChange={() => toggle(study.pmid)} className="mt-1 shrink-0 accent-accent" />
          <span className="min-w-0 break-words"><span className="font-medium">{study.title}</span><span className="text-muted-foreground"> ({study.year || "Year unavailable"}) · {eligible ? `PMID ${study.pmid}` : `Source: ${study.source ?? "Unknown"}`}</span>{!eligible && <span className="block text-xs text-muted-foreground">Not yet supported by PubMed-only comparison</span>}</span>
        </label>;
      })}</div>
      {chosen.length === 4 && <p className="mt-2 text-xs text-muted-foreground">Four selected. Deselect one to include another study.</p>}
      <nav className="mt-6 flex flex-wrap gap-2 border-b pb-3" aria-label="Evidence workflow">{([["characteristics", "2. Characteristics"], ["data", "3. Evidence data"], ["eligibility", "4. Eligibility"], ["results", "5. Results"]] as const).map(([key, label]) => <Button key={key} variant={step === key ? "default" : "outline"} aria-pressed={step === key} onClick={() => setStep(key)}>{label}</Button>)}</nav>
      <div hidden={step !== "characteristics"}><EvidenceAnalysis studies={chosen} onAnalysis={setAnalysis} /><StudyComparison studies={chosen} analysis={analysis} /></div>
      <div hidden={step === "characteristics"}><MetaAnalysisWorkbench studies={chosen} step={step === "characteristics" ? "data" : step} onStep={setStep} /></div>
    </>}
  </div>;
}
