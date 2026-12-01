import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bookmark, BookmarkCheck, ExternalLink } from "lucide-react";
import type { UnifiedStudy } from "@/lib/multisource-search";
import { savedStudyIdentity, toggleSaved, useSaved } from "@/lib/library";
import { Button } from "@/components/ui/button";

export function StudyCard({ s }: { s: UnifiedStudy }) {
  const identity = savedStudyIdentity(s);
  const saved = useSaved().some((x) => savedStudyIdentity(x) === identity);
  const [open, setOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => { setSaving(true); setSaveError(""); try { await toggleSaved(s); } catch (cause) { setSaveError(cause instanceof Error ? cause.message : "Could not save this study."); } finally { setSaving(false); } };
  const authors = s.authors.length > 4 ? `${s.authors.slice(0, 4).join(", ")}, et al.` : s.authors.join(", ");
  return (
    <article className="rounded-lg border bg-card p-4 md:p-5">
      <div className="flex gap-3">
        <h3 className="flex-1 text-base font-semibold leading-snug md:text-lg">{s.title}</h3>
        <Button onClick={save} disabled={saving} aria-label={saved ? "Unsave study" : "Save Study"} aria-pressed={saved} variant={saved ? "secondary" : "outline"} size="sm" className="h-fit shrink-0 px-2 py-2" title={saved ? "Remove from Saved References" : "Save to Saved References"}>
          {saved ? <BookmarkCheck /> : <Bookmark />}<span>{saved ? "Saved" : "Save Study"}</span>
        </Button>
      </div>
      {saveError && <p role="alert" className="mt-2 text-xs text-destructive">{saveError} <Link to="/auth" className="underline">Sign in</Link></p>}
      <p className="mt-1 text-sm text-muted-foreground">{authors || "No authors listed"}</p>
      <p className="mt-1 text-sm"><span className="italic">{s.journalFull || s.journal}</span>{s.year && ` · ${s.year}`}</p>
      <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
        <span className="rounded bg-secondary px-2 py-0.5 text-secondary-foreground">
          {s.recordType === "clinical-trial-registry" ? "Registered clinical trial" : s.recordType === "systematic-review" ? "Systematic review / meta-analysis" : s.recordType === "other" ? "Other record" : "Published literature"}
        </span>
        <span className="rounded bg-secondary px-2 py-0.5 text-secondary-foreground">
          {s.contentLabel ?? "Abstract"}: {s.contentLabel === "Registry summary" ? (s.abstract.length ? "Available" : "Unavailable") : (s.abstractAvailability === "available" || s.abstract.length ? "Available" : "Unavailable")}
        </span>
        {s.fullTextLinkAvailable && <span className="rounded bg-secondary px-2 py-0.5 text-secondary-foreground">Full-text link reported by source</span>}
      </div>
      {s.pubTypes.filter((t) => t !== "Journal Article").slice(0, 3).map((t) => (
        <span key={t} className="mr-1 mt-2 inline-block rounded bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">{t}</span>
      ))}
      {s.abstract.length ? (
        <div className="mt-3 text-sm leading-relaxed">
          <div className={open ? "" : "line-clamp-3"}>
            {s.abstract.map((p, i) => (
              <p key={i} className="mb-2">{p.label && <strong className="mr-1">{p.label}:</strong>}{p.text}</p>
            ))}
          </div>
          <button onClick={() => setOpen(!open)} className="text-sm font-medium text-accent">{open ? "Show less" : "Show full abstract"}</button>
        </div>
      ) : <p className="mt-3 text-sm italic text-muted-foreground">No abstract available from this record.</p>}
      {s.fieldSources && Object.keys(s.fieldSources).length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Field provenance: {(["title", "authors", "year", "journal", "doi", "abstract"] as const)
            .filter((field) => s.fieldSources?.[field])
            .map((field) => `${field}: ${s.fieldSources?.[field]}`)
            .join(" · ")}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
        <span>Primary record: {s.source}</span>{(s.sourcesFoundIn ?? [s.source]).length > 1 && <span>Also indexed in: {(s.sourcesFoundIn ?? [s.source]).filter((source) => source !== s.source).join(", ")}</span>}<span>Source record ID: {s.sourceId}</span>
        {s.doi && <a className="hover:text-accent" href={`https://doi.org/${s.doi}`} target="_blank" rel="noreferrer">DOI: {s.doi}</a>}
        <a className="inline-flex items-center gap-1 font-medium text-accent" href={s.url} target="_blank" rel="noreferrer">
          View at source <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </article>
  );
}
