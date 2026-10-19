import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { PicoRefinement } from "@/components/PicoRefinement";

export const Route = createFileRoute("/planner")({
  head: () => ({
    meta: [
      { title: "Research Planner — MedResearch AI" },
      { name: "description", content: "Draft a PICO question and review AI-generated research-planning suggestions, clearly distinguished from evidence." },
      { property: "og:title", content: "Research Planner — MedResearch AI" },
      { property: "og:description", content: "Draft a PICO question and review AI-generated research-planning suggestions, clearly distinguished from evidence." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Planner,
});

const KEY = "medresearch.plan.v1";
type Plan = { p: string; i: string; c: string; o: string; objectives: string[] };
const empty: Plan = { p: "", i: "", c: "", o: "", objectives: [""] };
const fields = [
  ["p", "Population / Problem", "e.g. adults with type 2 diabetes"],
  ["i", "Intervention / Exposure", "e.g. SGLT2 inhibitors"],
  ["c", "Comparison", "e.g. DPP-4 inhibitors"],
  ["o", "Outcome", "e.g. hospitalization for heart failure"],
] as const;

function Planner() {
  const [plan, setPlan] = useState<Plan>(empty);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try { const v = localStorage.getItem(KEY); if (v) setPlan(JSON.parse(v)); } catch { /* ignore */ }
    setLoaded(true);
  }, []);
  useEffect(() => { if (loaded) localStorage.setItem(KEY, JSON.stringify(plan)); }, [plan, loaded]);

  const question = plan.p && plan.i && plan.o
    ? `In ${plan.p}, does ${plan.i}${plan.c ? ` compared with ${plan.c}` : ""} affect ${plan.o}?` : "";
  const searchTerm = [plan.p, plan.i, plan.c, plan.o].filter(Boolean).join(" AND ");
  const setObj = (idx: number, v: string) => setPlan({ ...plan, objectives: plan.objectives.map((o, i) => (i === idx ? v : o)) });

  return (
    <div>
      <PageHeader title="Research Planner" sub="Frame your own question with PICO and outline your objectives. Saved in this browser." />
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="space-y-4">
          {fields.map(([k, label, ph]) => (
            <label key={k} className="block text-sm font-medium">{label}
              <input value={plan[k]} placeholder={ph} onChange={(e) => setPlan({ ...plan, [k]: e.target.value })}
                className="mt-1 h-10 w-full rounded-md border px-3 font-normal outline-none focus:ring-2 focus:ring-ring" />
            </label>
          ))}
          <div>
            <p className="text-sm font-medium">Research objectives</p>
            {plan.objectives.map((o, i) => (
              <div key={i} className="mt-2 flex gap-2">
                <input value={o} placeholder={i === 0 ? "Primary objective" : "Secondary objective"} onChange={(e) => setObj(i, e.target.value)}
                  className="h-10 flex-1 rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
                {plan.objectives.length > 1 && (
                  <button aria-label="Remove objective" onClick={() => setPlan({ ...plan, objectives: plan.objectives.filter((_, j) => j !== i) })} className="text-muted-foreground"><X className="h-4 w-4" /></button>
                )}
              </div>
            ))}
            <button onClick={() => setPlan({ ...plan, objectives: [...plan.objectives, ""] })} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent"><Plus className="h-4 w-4" /> Add objective</button>
          </div>
        </section>
        <section className="h-fit rounded-lg border bg-secondary p-5">
          <h2 className="text-lg font-semibold">Your outline</h2>
          <p className="mt-3 text-xs uppercase tracking-wide text-muted-foreground">Research question</p>
          <p className="mt-1 font-serif text-lg">{question || "Fill in Population, Intervention and Outcome to build your question."}</p>
          <p className="mt-4 text-xs uppercase tracking-wide text-muted-foreground">Objectives</p>
          <ol className="mt-1 list-decimal pl-5 text-sm">{plan.objectives.filter(Boolean).map((o, i) => <li key={i}>{o}</li>)}</ol>
          {searchTerm && (
            <Link to="/search" search={{ q: searchTerm, page: 1 }} className="mt-5 inline-block rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">Search PubMed for this</Link>
          )}
        </section>
      </div>
      <PicoRefinement question={question} onUseObjectives={(objectives) => setPlan({ ...plan, objectives })} />
    </div>
  );
}
