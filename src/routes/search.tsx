import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { AlertCircle, Loader2, Search } from "lucide-react";
import { searchAllSources } from "@/lib/multisource-search";
import { StudyCard } from "@/components/StudyCard";
import { PageHeader } from "@/components/AppShell";

const PAGE = 10;
const MAX_RECORDS_PER_SOURCE = 50;

export const Route = createFileRoute("/search")({
  validateSearch: z.object({ q: z.string().optional(), page: z.number().int().min(1).optional() }),
  head: () => ({
    meta: [
      { title: "Search Studies — MedResearch AI" },
      { name: "description", content: "Search biomedical literature and clinical trial registries across multiple sources." },
      { property: "og:title", content: "Search Studies — MedResearch AI" },
      { property: "og:description", content: "Search biomedical literature and clinical trial registries across multiple sources." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SearchPage,
});

const examples = ["SGLT2 inhibitors heart failure", "metformin cancer risk", "pediatric asthma inhaled corticosteroids"];

function SearchPage() {
  const { q = "", page = 1 } = Route.useSearch();
  const navigate = useNavigate({ from: "/search" });
  const [input, setInput] = useState(q);
  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["literature", q],
    queryFn: () => searchAllSources(q, MAX_RECORDS_PER_SOURCE),
    enabled: q.trim().length > 0,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const go = (term: string, p = 1) => {
    if (!term.trim()) return;
    navigate({ search: { q: term.trim(), page: p } });
    window.scrollTo({ top: 0 });
  };
  const pages = data ? Math.max(1, Math.ceil(data.studies.length / PAGE)) : 0;
  const currentPage = data && pages > 0 ? Math.min(page, pages) : page;
  const firstResult = data && data.studies.length > 0 ? (currentPage - 1) * PAGE + 1 : 0;
  const visibleStudies = data ? data.studies.slice((currentPage - 1) * PAGE, currentPage * PAGE) : [];
  const lastResult = data ? Math.min(currentPage * PAGE, data.studies.length) : 0;

  return (
    <div>
      <PageHeader title="Search Studies" sub="Enter a topic or research question. Search across PubMed, Europe PMC, OpenAlex, Crossref and ClinicalTrials.gov." />
      <form onSubmit={(e) => { e.preventDefault(); go(input); }} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. vitamin D supplementation fracture prevention"
            className="h-11 w-full rounded-md border bg-background pl-9 pr-3 outline-none focus:ring-2 focus:ring-ring" />
        </div>
        <button disabled={isFetching} className="h-11 rounded-md bg-primary px-5 font-medium text-primary-foreground disabled:opacity-60">Search</button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">Tip: PubMed syntax works, e.g. <code>asthma[tiab] AND randomized controlled trial[pt]</code></p>

      {!q && (
        <div className="mt-6 flex flex-wrap gap-2">
          {examples.map((e) => (
            <button key={e} onClick={() => { setInput(e); go(e); }} className="rounded-full border px-3 py-1 text-sm hover:border-accent hover:text-accent">{e}</button>
          ))}
        </div>
      )}

      {q && isFetching && !data && (
        <div className="mt-10 flex items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Searching scientific sources…</div>
      )}
      {q && error && (
        <div className="mt-6 flex gap-3 rounded-md border border-destructive/30 p-4 text-sm">
          <AlertCircle className="h-5 w-5 shrink-0 text-destructive" />
          <div><p className="font-medium">Couldn't complete literature search.</p><p className="text-muted-foreground">{(error as Error).message || "Check your connection and try again."}</p>
            <button onClick={() => refetch()} className="mt-2 font-medium text-accent">Retry</button></div>
        </div>
      )}
      {q && data && !error && (
        <div className="mt-6">
          <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
            {data.total.toLocaleString()} unique records retrieved for “{q}”{isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
          </p>
          {data.studies.length > 0 && <p className="mb-3 text-xs text-muted-foreground">Showing records {firstResult.toLocaleString()}–{lastResult.toLocaleString()} of {data.studies.length.toLocaleString()} retrieved unique records.</p>}
          <p className="mb-3 text-xs text-muted-foreground">The current result set is limited to the first {MAX_RECORDS_PER_SOURCE} records retrieved from each source. Reported match counts are not the number of records loaded.</p>
          {data.sources.some((source) => source.status === "error") && (
            <div role="status" className="mb-3 rounded-md border border-amber-500/40 p-3 text-sm">
              Some databases did not respond. Results include only successful sources; unavailable sources are listed below.
            </div>
          )}
          <div className="mb-4 flex flex-wrap gap-2" aria-label="Database search status">
            {data.sources.map((source) => (
              <span key={source.source} className="rounded-md border px-2 py-1 text-xs">
                {source.source}: {source.status === "ok" ? source.total.toLocaleString() + " reported matches" : "Unavailable (" + (source.error ?? "request failed") + ")" }{source.queryNote ? " · " + source.queryNote : ""}
              </span>
            ))}
          </div>
          {data.studies.length === 0 ? (
            <div className="rounded-lg border p-6 text-center">
              <p className="font-medium">No records found in the sources that responded.</p>
              <p className="mt-1 text-sm text-muted-foreground">Try alternative terms or synonyms. Source coverage varies by database.</p>
            </div>
          ) : (
            <div className="space-y-4">{visibleStudies.map((s, index) => <div key={`${s.source}:${s.sourceId}`}><p className="mb-1 text-xs font-medium text-muted-foreground">Record {(firstResult + index).toLocaleString()}</p><StudyCard s={s} /></div>)}</div>
          )}
          {pages > 1 && (
            <div className="mt-6 flex items-center justify-center gap-3 text-sm">
              <button disabled={currentPage <= 1 || isFetching} onClick={() => go(q, currentPage - 1)} className="rounded-md border px-3 py-1.5 disabled:opacity-40">Previous</button>
              <span>Page {currentPage.toLocaleString()} of {pages.toLocaleString()}</span>
              <button disabled={currentPage >= pages || isFetching} onClick={() => go(q, currentPage + 1)} className="rounded-md border px-3 py-1.5 disabled:opacity-40">Next</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
