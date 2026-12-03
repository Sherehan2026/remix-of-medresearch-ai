import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { AlertCircle, Loader2, Search } from "lucide-react";
import { searchPubMed } from "@/lib/pubmed";
import { searchEuropePMC } from "@/lib/europepmc";
import { mergeStudies } from "@/lib/study-identity";
import { StudyCard } from "@/components/StudyCard";
import { PageHeader } from "@/components/AppShell";

const PAGE = 10;
export const Route = createFileRoute("/search")({
  validateSearch: z.object({ q: z.string().optional(), page: z.number().int().min(1).optional() }),
  head: () => ({ meta: [
    { title: "Search Studies — MedResearch AI" },
    { name: "description", content: "Search source-linked medical literature in PubMed and Europe PMC." },
    { property: "og:title", content: "Search Studies — MedResearch AI" },
    { property: "og:description", content: "Search source-linked medical literature in PubMed and Europe PMC." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: SearchPage,
});
const examples = ["SGLT2 inhibitors heart failure", "metformin cancer risk", "pediatric asthma inhaled corticosteroids"];

function SearchPage() {
  const { q = "", page = 1 } = Route.useSearch();
  const navigate = useNavigate({ from: "/search" });
  const [input, setInput] = useState(q);
  const [source, setSource] = useState<"all" | "pubmed" | "europepmc">("all");
  const query = useQuery({
    queryKey: ["literature", source, q, page],
    queryFn: async () => {
      const start = (page - 1) * PAGE;
      if (source === "pubmed") {
        const result = await searchPubMed(q, start, PAGE);
        return { totals: { pubmed: result.total, europepmc: null as number | null }, studies: result.studies, errors: [] as string[], broadened: result.broadened, usedTerm: result.usedTerm };
      }
      if (source === "europepmc") {
        const result = await searchEuropePMC(q, start, PAGE);
        return { totals: { pubmed: null as number | null, europepmc: result.total }, studies: result.studies, errors: [] as string[], broadened: false, usedTerm: q };
      }
      const results = await Promise.allSettled([searchPubMed(q, start, PAGE), searchEuropePMC(q, start, PAGE)]);
      const pubmed = results[0].status === "fulfilled" ? results[0].value : null;
      const europe = results[1].status === "fulfilled" ? results[1].value : null;
      const errors = results.flatMap((result, index) => result.status === "rejected" ? [`${index === 0 ? "PubMed" : "Europe PMC"}: ${result.reason instanceof Error ? result.reason.message : "Unavailable"}`] : []);
      // An empty result is meaningful only when at least one database responded successfully.
      // If every selected source failed, surface a retryable error instead of "No studies found".
      if (!pubmed && !europe) {
        throw new Error(`All selected literature sources are unavailable. ${errors.join(" ")}`);
      }
      const studies = mergeStudies([...(pubmed?.studies ?? []), ...(europe?.studies ?? [])]);
      return { totals: { pubmed: pubmed?.total ?? null, europepmc: europe?.total ?? null }, studies, errors, broadened: Boolean(pubmed?.broadened), usedTerm: pubmed?.usedTerm || q };
    },
    enabled: q.trim().length > 0, placeholderData: keepPreviousData, staleTime: 5 * 60_000, retry: 1,
  });
  const { data, isFetching, error, refetch } = query;
  const go = (term: string, p = 1) => { if (!term.trim()) return; navigate({ search: { q: term.trim(), page: p } }); window.scrollTo({ top: 0 }); };
  const pageTotal = source === "pubmed" ? data?.totals.pubmed : source === "europepmc" ? data?.totals.europepmc : null;
  const pages = source === "all"
    ? Math.max(0, ...[data?.totals.pubmed, data?.totals.europepmc].filter((total): total is number => total !== null && total !== undefined).map((total) => Math.ceil(Math.min(total, 9990) / PAGE)))
    : pageTotal === null || pageTotal === undefined ? 0 : Math.ceil(Math.min(pageTotal, 9990) / PAGE);
  return <div>
    <PageHeader title="Search Studies" sub="Search PubMed and Europe PMC. Every record retains its source and original identifiers." />
    <form onSubmit={(e) => { e.preventDefault(); go(input); }} className="flex gap-2">
      <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. vitamin D supplementation fracture prevention" className="h-11 w-full rounded-md border bg-background pl-9 pr-3 outline-none focus:ring-2 focus:ring-ring" /></div>
      <button disabled={isFetching} className="h-11 rounded-md bg-primary px-5 font-medium text-primary-foreground disabled:opacity-60">Search</button>
    </form>
    <div className="mt-3 flex flex-wrap gap-2" aria-label="Search source">
      {(["all", "pubmed", "europepmc"] as const).map((key) => <button key={key} type="button" aria-pressed={source === key} onClick={() => { setSource(key); if (page !== 1) navigate({ search: { q, page: 1 } }); }} className={`rounded-full border px-3 py-1.5 text-sm ${source === key ? "border-accent bg-accent/10 text-accent" : "text-muted-foreground"}`}>{key === "all" ? "All sources" : key === "pubmed" ? "PubMed" : "Europe PMC"}</button>)}
    </div>
    <p className="mt-2 text-xs text-muted-foreground">PubMed syntax is supported when PubMed is selected. Combined search uses the same text query independently in each source.</p>
    {!q && <div className="mt-6 flex flex-wrap gap-2">{examples.map((e) => <button key={e} onClick={() => { setInput(e); go(e); }} className="rounded-full border px-3 py-1 text-sm hover:border-accent hover:text-accent">{e}</button>)}</div>}
    {q && isFetching && !data && <div className="mt-10 flex items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Searching selected databases…</div>}
    {q && error && <div className="mt-6 flex gap-3 rounded-md border border-destructive/30 p-4 text-sm"><AlertCircle className="h-5 w-5 shrink-0 text-destructive" /><div><p className="font-medium">Search failed.</p><p className="text-muted-foreground">{(error as Error).message || "Check your connection and try again."}</p><button onClick={() => refetch()} className="mt-2 font-medium text-accent">Retry</button></div></div>}
    {q && data && !error && <div className="mt-6">
      {data.errors.length > 0 && <div role="status" className="mb-3 rounded-md border p-3 text-sm"><p className="font-medium">Some sources did not respond:</p>{data.errors.map((message) => <p key={message} className="text-muted-foreground">{message}</p>)}</div>}
      {data.broadened && <div className="mb-3 rounded-md border border-accent/40 bg-accent/5 p-3 text-sm">PubMed returned no exact matches. Showing broader PubMed query <code>{data.usedTerm}</code>; Europe PMC results retain the original query.</div>}
      <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">{source === "all" ? "Combined results from the current page (duplicates removed within this page)" : `${(pageTotal ?? 0).toLocaleString()} results in ${source === "pubmed" ? "PubMed" : "Europe PMC"}`}{isFetching && <Loader2 className="h-4 w-4 animate-spin" />}</p>
      {data.studies.length === 0 ? data.errors.length > 0 ? <div role="status" className="rounded-lg border border-amber-500/30 p-6 text-center"><p className="font-medium">Search incomplete — no matching records were returned by the sources that responded.</p><p className="mt-1 text-sm text-muted-foreground">At least one selected database was unavailable, so this result cannot confirm that no matching studies exist across all selected sources.</p><button onClick={() => refetch()} className="mt-3 font-medium text-accent">Retry search</button><p className="mt-2 text-xs text-muted-foreground">You can also try broader terms or synonyms.</p></div> : <div className="rounded-lg border p-6 text-center"><p className="font-medium">No studies found.</p><p className="mt-1 text-sm text-muted-foreground">The selected source returned no matching records. Try broader terms or synonyms.</p></div> : <div className="space-y-4">{data.studies.map((study, index) => <StudyCard key={studyIdentityKey(study, index)} s={study} />)}</div>}
      {source === "all" && <p className="mb-3 text-xs text-muted-foreground">Source totals: PubMed {data.totals.pubmed === null ? "unavailable" : data.totals.pubmed.toLocaleString()} · Europe PMC {data.totals.europepmc === null ? "unavailable" : data.totals.europepmc.toLocaleString()}. No combined total is claimed because duplicates may occur across pages.</p>}
      {pages > 1 && <div className="mt-6 flex items-center justify-center gap-3 text-sm"><button disabled={page <= 1 || isFetching} onClick={() => go(q, page - 1)} className="rounded-md border px-3 py-1.5 disabled:opacity-40">Previous</button><span>Page {page} of {pages.toLocaleString()}</span><button disabled={page >= pages || isFetching} onClick={() => go(q, page + 1)} className="rounded-md border px-3 py-1.5 disabled:opacity-40">Next</button></div>}
    </div>}
  </div>;
}
function studyIdentityKey(study: import("@/lib/pubmed").Study, index: number) {
  // Records without a verified identifier must remain visible and must not share a React key.
  return study.pmid ? `pmid:${study.pmid}` : study.doi ? `doi:${study.doi.toLowerCase().replace(/^https?:\\/\\/(dx\\.)?doi\\.org\\//, "")}` : study.sourceId ? `${study.source}:${study.sourceId}` : `unverified-record:${index}`;
}
