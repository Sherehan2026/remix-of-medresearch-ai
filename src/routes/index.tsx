import { createFileRoute, Link } from "@tanstack/react-router";
import { BookMarked, GitCompare, NotebookPen, Search, ShieldCheck } from "lucide-react";
import { useSaved } from "@/lib/library";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "MedResearch AI — Medical research assistant" },
      { name: "description", content: "Discover source-linked medical literature, compare evidence, plan research and manage references." },
      { property: "og:title", content: "MedResearch AI — Medical research assistant" },
      { property: "og:description", content: "Search real PubMed studies, compare evidence, plan research and format Vancouver citations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

const sections = [
  { to: "/search", title: "Search Studies", desc: "Discover source-linked publications across scholarly research databases.", icon: Search, status: "Live" },
  { to: "/compare", title: "Compare Evidence", desc: "Review study characteristics and assess compatible evidence transparently.", icon: GitCompare, status: "Live" },
  { to: "/planner", title: "Research Planner", desc: "Draft PICO questions and review AI planning suggestions.", icon: NotebookPen, status: "AI-powered" },
  { to: "/saved", title: "Saved References", desc: "Organize references and export Vancouver, RIS and BibTeX citations.", icon: BookMarked, status: "Live" },
] as const;

function Dashboard() {
  const saved = useSaved();
  return (
    <div>
      <section className="rounded-xl bg-primary p-6 text-primary-foreground md:p-10">
        <p className="text-sm font-medium text-accent">For clinicians, students & researchers</p>
        <h1 className="mt-2 max-w-2xl text-3xl font-semibold md:text-4xl">Evidence you can trace back to the source.</h1>
        <p className="mt-3 max-w-xl text-primary-foreground/75">Discover research across scholarly databases. Every record links back to its source.</p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link to="/search" className="inline-flex items-center gap-2 rounded-md bg-accent px-5 py-2.5 font-medium text-accent-foreground">
            <Search className="h-4 w-4" /> Try as guest
          </Link>
          <Link to="/auth" className="inline-flex items-center rounded-md border border-primary-foreground/40 px-5 py-2.5 font-medium text-primary-foreground hover:bg-primary-foreground/10">
            Create an account
          </Link>
        </div>
        <p className="mt-4 max-w-2xl text-sm text-primary-foreground/75">
          No account is needed to search, temporarily compare up to four studies, or draft a PICO question. Sign in to save references and projects or use AI analysis and statistical pooling.
        </p>
      </section>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {sections.map((s) => (
          <Link key={s.to} to={s.to} className="group rounded-lg border bg-card p-5 transition hover:border-accent">
            <div className="flex items-center justify-between">
              <s.icon className="h-6 w-6 text-accent" />
              <span className="rounded-full bg-secondary px-2 py-0.5 text-xs">{s.status}</span>
            </div>
            <h2 className="mt-3 text-lg font-semibold group-hover:text-accent">{s.title}</h2>
            <p className="text-sm text-muted-foreground">{s.desc}</p>
            {s.to === "/saved" && <p className="mt-2 text-sm font-medium">{saved.length} saved</p>}
          </Link>
        ))}
      </div>
      <div className="mt-6 flex gap-3 rounded-lg border p-4 text-sm text-muted-foreground">
        <ShieldCheck className="h-5 w-5 shrink-0 text-accent" />
        <p>Research integrity: Database records are source-linked publications, not proof of study quality. AI extraction and interpretations require source verification; planning suggestions are not evidence. Statistical pooling requires reviewed, compatible data and does not replace critical appraisal.</p>
      </div>
    </div>
  );
}
