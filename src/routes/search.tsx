import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { z } from "zod";
import { AlertCircle, Loader2, Search } from "lucide-react";
import { searchPubMed } from "@/lib/pubmed";
import { StudyCard } from "@/components/StudyCard";
import { PageHeader } from "@/components/AppShell";
import { areAllSearchProvidersUnavailable, getSearchProviderStatusLabel, hasIncompleteSearchProvider } from "@/lib/search-status";

const PAGE = 10;
const SEARCH_WINDOW = 100;

export const Route = createFileRoute("/search")({
  validateSearch: z.object({ q: z.string().optional(), page: z.number().int().min(1).optional() }),
  head: () => ({
    meta: [
      { title: "Search Studies — MedResearch AI" },
      { name: "description", content: "Search source-linked publications across multiple research databases by topic or clinical question." },
      { property: "og:title", content: "Search Studies — MedResearch AI" },
      { property: "og:description", content: "Search source-linked publications across PubMed, Europe PMC, OpenAlex and Crossref." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SearchPage,
});

const examples = ["SGLT2 inhibitors heart failure", "metformin cancer risk", "pediatric asthma inhaled corticosteroids"];

export function SearchPage() {
  const { q = "", page = 1 } = Route.useSearch();
  const navigate = useNavigate({ from: "/search" });
  const [input, setInput] = useState(q);
  useEffect(() => { setInput(q); }, [q]);
  // The unified result window contains at most ten pages. Clamp a manually
  // edited URL before issuing provider requests, not only after results arrive.
  const requestedPage = Math.min(Math.max(1, page), SEARCH_WINDOW / PAGE);
  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["literature-search", q, requestedPage],
    queryFn: ({ signal }) => searchPubMed(q, (requestedPage - 1) * PAGE, PAGE, signal),
    enabled: q.trim().length > 0,
    staleTime: 5 * 60_000,
    retry: (failureCount, error) => {
      // Cancellation is a lifecycle event, not a failed search; permanent HTTP
      // errors should not be repeated. Retry one transient/network failure only.
      if (error instanceof Error && error.name === "AbortError") return false;
      const status = error instanceof Error ? Number(error.message.match(/HTTP (\d{3})/)?.[1]) : 0;
      if (status && ![408, 429, 500, 502, 503, 504].includes(status)) return false;
      return failureCount < 1;
    },
  });
  const go = (term: string, p = 1) => {
    if (!term.trim()) return;
    navigate({ search: { q: term.trim(), page: p } });
    window.scrollTo({ top: 0 });
  };
  const pages = data ? Math.ceil(data.uniqueCount / PAGE) : 0;
  // Keep stale or manually edited URL page values inside the available result window.
  const safePage = data && pages > 0 ? Math.min(page, pages) : 1;
  useEffect(() => {
    const lastAvailablePage = pages > 0 ? pages : 1;
    if (data && page > lastAvailablePage && !isFetching) {
      navigate({ search: { q, page: lastAvailablePage }, replace: true });
    }
  }, [data, isFetching, navigate, page, pages, q]);
  // searchStudies already returns the requested page slice; do not paginate it a second time.
  const visibleStudies = data?.studies ?? [];
  const allSourcesUnavailable = Boolean(data && areAllSearchProvidersUnavailable(data.sourceStatus));
  const hasIncompleteSourceResponse = Boolean(data && hasIncompleteSearchProvider(data.sourceStatus));

  return (
    <div>
      <PageHeader title="Search Studies" sub="Search publications across PubMed, Europe PMC, OpenAlex and Crossref." />
      <form onSubmit={(e) => { e.preventDefault(); go(input); }} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. vitamin D supplementation fracture prevention"
            className="h-11 w-full rounded-md border bg-background pl-9 pr-3 outline-none focus:ring-2 focus:ring-ring" />
        </div>
        <button disabled={isFetching} className="h-11 rounded-md bg-primary px-5 font-medium text-primary-foreground disabled:opacity-60">Search</button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">Tip: PubMed syntax works, e.g. <code>asthma[tiab] AND randomized controlled trial[pt]</code></p>
      <p className="mt-1 text-xs text-muted-foreground">PubMed field tags and Boolean syntax are passed unchanged to the other databases, but those providers may interpret or reject PubMed-specific syntax differently. Their results are supplementary discovery, not an equivalent PubMed search.</p>

      {!q && (
        <div className="mt-6 flex flex-wrap gap-2">
          {examples.map((e) => (
            <button key={e} onClick={() => { setInput(e); go(e); }} className="rounded-full border px-3 py-1 text-sm hover:border-accent hover:text-accent">{e}</button>
          ))}
        </div>
      )}

      {q && isFetching && !data && (
        <div className="mt-10 flex items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Searching research databases…</div>
      )}
      {q && error && (
        <div className="mt-6 flex gap-3 rounded-md border border-destructive/30 p-4 text-sm">
          <AlertCircle className="h-5 w-5 shrink-0 text-destructive" />
          <div><p className="font-medium">Could not complete the literature search.</p><p className="text-muted-foreground">{(error as Error).message || "Check your connection and try again."}</p>
            <button onClick={() => refetch()} className="mt-2 font-medium text-accent">Retry</button></div>
        </div>
      )}
      {q && data && !error && (
        <div className="mt-6">
          {data.broadened && (
            <div className="mb-3 rounded-md border border-accent/40 bg-accent/5 p-3 text-sm">
              PubMed returned no exact matches for “{q}”. PubMed is showing broader results for <code>{data.usedTerm}</code>; Europe PMC, OpenAlex and Crossref searched the original query. Check each record’s relevance carefully.
            </div>
          )}
          <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
            {visibleStudies.length.toLocaleString()} unique records displayed for “{q}”{isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
          </p>
          <p className="mb-3 text-xs text-muted-foreground">
            Ordering note: Results are interleaved across sources to show source diversity. This is not a validated cross-database relevance ranking; assess each record against your research question.
          </p>
          <div className="mb-4 rounded-md border p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Source checks</p>
            <p>PubMed: {getSearchProviderStatusLabel(data.sourceStatus.pubmed, data.pubmedTotal)} · Europe PMC: {getSearchProviderStatusLabel(data.sourceStatus.europePmc, data.europePmcTotal)} · OpenAlex: {getSearchProviderStatusLabel(data.sourceStatus.openAlex, data.openAlexTotal)} · Crossref search: {getSearchProviderStatusLabel(data.sourceStatus.crossrefSearch, data.crossrefTotal)} · DOI enrichment: {data.sourceStatus.crossref === "ok" ? "Complete" : data.sourceStatus.crossref === "partial" ? "Partial" : data.sourceStatus.crossref === "not-needed" ? "Not needed · no DOI candidates" : "Unavailable"}</p>
            {data.sourceErrors && Object.keys(data.sourceErrors).length > 0 && (
              <ul className="mt-2 space-y-1 text-destructive">
                {Object.entries(data.sourceErrors).map(([source, message]) => (
                  <li key={source}>{source}: {message}</li>
                ))}
              </ul>
            )}
            <p className="mt-1">Source hit counts (not unique totals): PubMed {data.pubmedTotal.toLocaleString()} · Europe PMC {data.europePmcTotal.toLocaleString()} · OpenAlex {data.openAlexTotal.toLocaleString()} · Crossref {data.crossrefTotal.toLocaleString()}. Counts can overlap because the same publication may appear in more than one source.</p>
            <p className="mt-1">Record validation before cross-source deduplication — PubMed: {data.sourceDiagnostics.pubmed.fetchedIds} IDs received, {data.sourceDiagnostics.pubmed.requestedIds} valid IDs requested, {data.sourceDiagnostics.pubmed.rejectedIds} malformed IDs rejected, {data.sourceDiagnostics.pubmed.returnedDetails} details returned, {data.sourceDiagnostics.pubmed.missingDetails} details missing · Europe PMC: {data.sourceDiagnostics.europePmc.fetchedRecords} fetched, {data.sourceDiagnostics.europePmc.acceptedRecords} accepted, {data.sourceDiagnostics.europePmc.rejectedRecords} rejected · OpenAlex: {data.sourceDiagnostics.openAlex.fetchedRecords} fetched, {data.sourceDiagnostics.openAlex.acceptedRecords} accepted, {data.sourceDiagnostics.openAlex.rejectedRecords} rejected · Crossref: {data.sourceDiagnostics.crossrefSearch.fetchedRecords} fetched, {data.sourceDiagnostics.crossrefSearch.acceptedRecords} accepted, {data.sourceDiagnostics.crossrefSearch.rejectedRecords} rejected.</p>
            <p className="mt-1">Crossref is a broad scholarly DOI and publication-metadata registry, not a medical-specialty database. Its records are included as supplementary discovery and metadata.</p>
          </div>
          {!allSourcesUnavailable && data.studies.length > 0 && hasIncompleteSourceResponse && (
            <div role="status" className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
              <p className="font-medium">Partial literature search coverage</p>
              <p className="mt-1 text-muted-foreground">One or more research providers failed or returned incomplete data. The studies shown are the records successfully retrieved from the available sources; they do not represent complete coverage of all connected databases. Review the source checks and retry later if comprehensive coverage is required.</p>
            </div>
          )}
          {allSourcesUnavailable ? (
            <div role="alert" className="rounded-lg border border-destructive/30 p-5">
              <p className="font-medium">Literature search is temporarily unavailable.</p>
              <p className="mt-1 text-sm text-muted-foreground">None of the connected research providers returned a response. This does not mean that no studies exist. Please try again later.</p>
            </div>
          ) : data.studies.length === 0 && hasIncompleteSourceResponse ? (
            <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-6 text-center">
              <p className="font-medium">The search returned incomplete results.</p>
              <p className="mt-1 text-sm text-muted-foreground">At least one research provider failed or returned a partial response, and no verifiable study records were available to display. This does not establish that no studies exist. Review the source checks above and try the search again later.</p>
            </div>
          ) : data.studies.length === 0 ? (
            <div className="rounded-lg border p-6 text-center">
              <p className="font-medium">No studies found in the available sources.</p>
              <p className="mt-1 text-sm text-muted-foreground">Try fewer or broader terms, check spelling, or use synonyms (e.g. “MI” → “myocardial infarction”).</p>
            </div>
          ) : (
            <div className="space-y-4">{visibleStudies.map((s, index) => <StudyCard key={`${s.pmid}:${s.source ?? "unknown"}:${index}`} s={s} />)}</div>
          )}
          {data.windowTruncated && (
            <p className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">Showing a bounded window of up to {SEARCH_WINDOW} unique records. One or more sources have additional matching records; results beyond this window are not included in these pages.</p>
          )}
          {pages > 1 && (
            <div className="mt-6 flex items-center justify-center gap-3 text-sm">
              <button disabled={safePage <= 1 || isFetching} onClick={() => go(q, safePage - 1)} className="rounded-md border px-3 py-1.5 disabled:opacity-40">Previous</button>
              <span>Page {safePage} of {pages.toLocaleString()} <span className="text-muted-foreground">(within the unified result window)</span></span>
              <button disabled={safePage >= pages || isFetching} onClick={() => go(q, safePage + 1)} className="rounded-md border px-3 py-1.5 disabled:opacity-40">Next</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
