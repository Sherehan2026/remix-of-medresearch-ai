import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bookmark, BookmarkCheck, ExternalLink } from "lucide-react";
import { studyIdentifierLabel, type Study } from "@/lib/pubmed";
import { toggleSaved, useSaved } from "@/lib/library";
import { Button } from "@/components/ui/button";

export function StudyCard({ s }: { s: Study }) {
  const saved = useSaved().some((x) => x.pmid === s.pmid);
  const [open, setOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => { setSaving(true); setSaveError(""); try { await toggleSaved(s); } catch (cause) { setSaveError(cause instanceof Error ? cause.message : "Could not save this study."); } finally { setSaving(false); } };
  const authors = s.authors.length > 4 ? `${s.authors.slice(0, 4).join(", ")}, et al.` : s.authors.join(", ");
  const candidateSourceUrl = s.sourceUrl || (/^\d+$/.test(s.pmid) ? `https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/` : s.doi ? `https://doi.org/${encodeURIComponent(s.doi.trim())}` : "");
  let verifiedSourceUrl = "";
  try {
    const parsed = new URL(candidateSourceUrl);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") verifiedSourceUrl = parsed.toString();
  } catch { /* Never render a placeholder or malformed source as an original-study link. */ }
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
      <div className="mt-2 flex flex-wrap gap-1">{(s.metadataSources ?? [s.source ?? "PubMed"]).map((source) => <span key={source} className="rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">{source}</span>)}</div>
      <p className="mt-1 text-sm"><span className="italic">{s.journalFull || s.journal}</span>{s.year && ` · ${s.year}`}</p>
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
      ) : <p className="mt-3 text-sm italic text-muted-foreground">No abstract available from the indexed source.</p>}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
        <span>{studyIdentifierLabel(s)}</span>
        {s.doi && <a className="hover:text-accent" href={`https://doi.org/${encodeURIComponent(s.doi)}`} target="_blank" rel="noreferrer">DOI: {s.doi}</a>}
        {verifiedSourceUrl ? (
          <a className="inline-flex items-center gap-1 font-medium text-accent" href={verifiedSourceUrl} target="_blank" rel="noopener noreferrer">
            View original source <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <span className="italic">Original source link unavailable</span>
        )}
      </div>
    </article>
  );
}
