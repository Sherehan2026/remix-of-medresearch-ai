import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bookmark, BookmarkCheck, ExternalLink } from "lucide-react";
import type { Study } from "@/lib/pubmed";
import { toggleSaved, useSaved } from "@/lib/library";
import { studyIdentity } from "@/lib/study-identity";
import { fetchPmcFullText, type PmcFullText } from "@/lib/pmc";
import { lookupCrossrefDoi, type CrossrefMetadata } from "@/lib/crossref";
import { Button } from "@/components/ui/button";

export function StudyCard({ s }: { s: Study }) {
  const identity = studyIdentity(s);
  const saved = useSaved().some((x) => studyIdentity(x) === identity);
  const [open, setOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [fullText, setFullText] = useState<PmcFullText | null>(null);
  const [fullTextLoading, setFullTextLoading] = useState(false);
  const [fullTextError, setFullTextError] = useState("");
  const [crossref, setCrossref] = useState<CrossrefMetadata | null>(null);
  const [crossrefLoading, setCrossrefLoading] = useState(false);
  const [crossrefError, setCrossrefError] = useState("");
  const save = async () => { setSaving(true); setSaveError(""); try { await toggleSaved(s); } catch (cause) { setSaveError(cause instanceof Error ? cause.message : "Could not save this study."); } finally { setSaving(false); } };
  const loadFullText = async () => {
    if (!s.pmcid || fullTextLoading) return;
    setFullTextLoading(true); setFullTextError("");
    try { setFullText(await fetchPmcFullText(s.pmcid)); }
    catch (cause) { setFullTextError(cause instanceof Error ? cause.message : "Could not retrieve PMC full text."); }
    finally { setFullTextLoading(false); }
  };
  const checkCrossref = async () => {
    if (!s.doi || crossrefLoading) return;
    setCrossrefLoading(true); setCrossrefError("");
    try { setCrossref(await lookupCrossrefDoi(s.doi)); }
    catch (cause) { setCrossrefError(cause instanceof Error ? cause.message : "Could not retrieve Crossref metadata."); }
    finally { setCrossrefLoading(false); }
  };
  const authors = s.authors.length > 4 ? `${s.authors.slice(0, 4).join(", ")}, et al.` : s.authors.join(", ");
  const hasFuturePublicationDate = Boolean(s.publicationDate && /^\d{4}-\d{2}-\d{2}$/.test(s.publicationDate) && s.publicationDate > new Date().toISOString().slice(0, 10));
  const sourceUrl = s.url || (s.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/` : s.doi ? `https://doi.org/${s.doi}` : "");
  return <article className="rounded-lg border bg-card p-4 md:p-5">
    <div className="flex gap-3"><h3 className="flex-1 text-base font-semibold leading-snug md:text-lg">{s.title}</h3>
      <Button onClick={save} disabled={saving || identity.endsWith(":")} aria-label={saved ? "Unsave study" : "Save Study"} aria-pressed={saved} variant={saved ? "secondary" : "outline"} size="sm" className="h-fit shrink-0 px-2 py-2" title={saved ? "Remove from Saved References" : "Save to Saved References"}>
        {saved ? <BookmarkCheck /> : <Bookmark />}<span>{saved ? "Saved" : "Save Study"}</span>
      </Button></div>
    {saveError && <p role="alert" className="mt-2 text-xs text-destructive">{saveError} <Link to="/auth" className="underline">Sign in</Link></p>}
    <p className="mt-1 text-sm text-muted-foreground">{authors || "No authors listed"}</p>
    <p className="mt-1 text-sm"><span className="italic">{s.journalFull || s.journal}</span>{s.year && ` · ${s.year}`}</p>
    {hasFuturePublicationDate && <p role="note" className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-xs text-amber-800 dark:text-amber-300">The source reports a future first-publication date ({s.publicationDate}). Verify this record before relying on its publication date.</p>}
    <p className="mt-1 text-xs text-muted-foreground">Source: {(s.sourceDatabases ?? [s.source ?? "PubMed"]).join(", ")}</p>
    {Boolean(s.sourceIdentifiers?.length) && <p className="mt-1 text-xs text-muted-foreground">Source record IDs: {s.sourceIdentifiers!.map((item) => `${item.source}: ${item.id}`).join(" · ")}</p>}
    {Boolean(s.fieldSources && Object.keys(s.fieldSources).length) && <details className="mt-2 rounded-md border px-3 py-2">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Metadata provenance · source for each field</summary>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
        {Object.entries(s.fieldSources ?? {}).map(([field, source]) => <div key={field} className="flex justify-between gap-2 border-b border-border/50 py-1">
          <dt className="capitalize text-muted-foreground">{field.replace(/([A-Z])/g, " $1")}</dt>
          <dd className="text-right font-medium">{source}</dd>
        </div>)}
      </dl>
      <p className="mt-2 text-[11px] text-muted-foreground">The source shown is the database that supplied the displayed field. Missing values are not inferred.</p>
    </details>}
    {s.pubTypes.filter((t) => t !== "Journal Article").slice(0, 3).map((t) => <span key={t} className="mr-1 mt-2 inline-block rounded bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">{t}</span>)}
    {s.abstract.length ? <div className="mt-3 text-sm leading-relaxed"><div className={open ? "" : "line-clamp-3"}>{s.abstract.map((p, i) => <p key={i} className="mb-2">{p.label && <strong className="mr-1">{p.label}:</strong>}{p.text}</p>)}</div><button onClick={() => setOpen(!open)} className="text-sm font-medium text-accent">{open ? "Show less" : "Show full abstract"}</button></div> : <p className="mt-3 text-sm italic text-muted-foreground">No abstract available in this source.</p>}
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
      {s.pmid && <span>PMID: {s.pmid}</span>}{s.pmcid && <span>PMCID: {s.pmcid}</span>}
      {s.doi && <a className="hover:text-accent" href={`https://doi.org/${s.doi}`} target="_blank" rel="noreferrer">DOI: {s.doi}</a>}
      {sourceUrl && <a className="inline-flex items-center gap-1 font-medium text-accent" href={sourceUrl} target="_blank" rel="noreferrer">View source <ExternalLink className="h-3 w-3" /></a>}
      {s.doi && <button type="button" onClick={checkCrossref} disabled={crossrefLoading} className="font-medium text-accent disabled:opacity-50">{crossrefLoading ? "Checking DOI…" : crossref ? "Crossref metadata loaded" : "Check DOI metadata (Crossref)"}</button>}
      {s.pmcid && <button type="button" onClick={loadFullText} disabled={fullTextLoading} className="font-medium text-accent disabled:opacity-50">{fullTextLoading ? "Loading PMC full text…" : fullText ? "Full text loaded" : "Retrieve PMC full text"}</button>}
    </div>
    {crossrefError && <p role="alert" className="mt-3 rounded-md border border-amber-500/40 p-3 text-xs text-amber-800 dark:text-amber-300">{crossrefError}</p>}
    {crossref && <section className="mt-4 rounded-md border p-3" aria-label="Crossref DOI metadata">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">Crossref DOI metadata</h4><a className="text-xs text-accent underline" href={crossref.sourceUrl} target="_blank" rel="noreferrer">Open Crossref record</a></div>
      <p className="mt-2 text-sm">{crossref.title || "Title not deposited"}</p>
      <p className="mt-1 text-xs text-muted-foreground">{crossref.authors.length ? crossref.authors.join(", ") : "Authors not deposited"}</p>
      <p className="mt-1 text-xs text-muted-foreground">{[crossref.journal, crossref.year, crossref.volume && `Vol. ${crossref.volume}`, crossref.issue && `Issue ${crossref.issue}`, crossref.pages && `Pages ${crossref.pages}`].filter(Boolean).join(" · ") || "No additional publication details deposited"}</p>
      <p className="mt-2 text-xs text-muted-foreground">Metadata deposited with Crossref; this lookup checks bibliographic registration, not the scientific validity or clinical relevance of the study.</p>
    </section>}
    {fullTextError && <p role="alert" className="mt-3 rounded-md border border-amber-500/40 p-3 text-xs text-amber-800 dark:text-amber-300">{fullTextError}</p>}
    {fullText && <section className="mt-4 rounded-md border p-3" aria-label="PMC full text">
      <p className="text-xs text-muted-foreground">PMC full text · {fullText.pmcid} · License: {fullText.license}</p>
      <p className="mt-1 text-xs text-muted-foreground">{fullText.accessNote}</p>
      <div className="mt-3 max-h-96 space-y-3 overflow-auto">
        {fullText.passages.map((passage, index) => <div key={index}>
          <h4 className="text-sm font-semibold">{passage.section}</h4>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{passage.text}</p>
        </div>)}
      </div>
      <a className="mt-3 inline-flex text-xs font-medium text-accent underline" href={fullText.sourceUrl} target="_blank" rel="noreferrer">Open original PMC full text</a>
    </section>}
  </article>;
}
