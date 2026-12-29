import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bookmark, BookmarkCheck, ExternalLink, GitCompare } from "lucide-react";
import { formatPublicationTypeLabel, studyIdentifierLabel, verifiedStudyFieldSourceUrl, verifiedStudyAbstractSourceUrl, verifiedStudyDoiUrl, verifiedStudyPrimarySourceUrl, type PubMedEditorialFlag, type Study, type StudyField } from "@/lib/pubmed";
import { toggleSaved, useSaved } from "@/lib/library";
import { useAuthLifecycle } from "@/lib/auth-lifecycle";
import { guestComparisonLimit, toggleGuestComparison, useGuestComparison } from "@/lib/guest-comparison";
import { Button } from "@/components/ui/button";

function formatPubMedPublicationDate(date: { year: string; month?: string; day?: string; medlineDate?: string }): string {
  const calendarDate = [date.year, date.month, date.day].filter(Boolean).join(" ");
  return calendarDate || date.medlineDate || "Date not supplied";
}

const editorialFlagLabels: Record<PubMedEditorialFlag, string> = {
  retracted: "This publication is marked as retracted.",
  retraction_notice: "This record is a retraction notice, not the original study.",
  has_expression_of_concern: "An expression of concern is linked to this publication.",
  expression_of_concern_notice: "This record is an expression-of-concern notice.",
  has_correction: "A correction notice is linked to this publication.",
  correction_notice: "This record is a correction notice, not the original study.",
  republished_version_requires_review: "This record is linked to a corrected or retracted republication; verify which version is appropriate before use.",
};

export function StudyCard({ s }: { s: Study }) {
  const auth = useAuthLifecycle();
  const saved = useSaved().some((x) => x.pmid === s.pmid);
  const guestComparison = useGuestComparison();
  const guestSelected = guestComparison.some((x) => x.pmid === s.pmid);
  const [open, setOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => { setSaving(true); setSaveError(""); try { await toggleSaved(s); } catch (cause) { setSaveError(cause instanceof Error ? cause.message : "Could not save this study."); } finally { setSaving(false); } };
  const conflictedFields = new Set(s.metadataConflicts ?? []);
  const authors = conflictedFields.has("authors")
    ? ""
    : s.authors.length > 4 ? `${s.authors.slice(0, 4).join(", ")}, et al.` : s.authors.join(", ");
  const displayJournal = !conflictedFields.has("journalFull") && !conflictedFields.has("journal")
    ? s.journalFull || s.journal
    : "";
  const displayPubTypes = conflictedFields.has("pubTypes") ? [] : s.pubTypes;
  const abstractSourceUrl = verifiedStudyAbstractSourceUrl(s);
  const originalSourceUrl = verifiedStudyPrimarySourceUrl(s);
  const fieldLabels: Partial<Record<StudyField, string>> = {
    title: "Title",
    authors: "Authors",
    journal: "Journal",
    journalFull: "Full journal name",
    year: "Publication year",
    volume: "Volume",
    issue: "Issue",
    pages: "Pages",
    doi: "DOI",
    pubTypes: "Publication type",
  };
  const populatedFields: StudyField[] = [
    ...(s.title && !conflictedFields.has("title") ? ["title" as const] : []),
    ...(s.authors.length && !conflictedFields.has("authors") ? ["authors" as const] : []),
    ...(s.journal && !conflictedFields.has("journal") && !conflictedFields.has("journalFull") ? ["journal" as const] : []),
    ...(s.journalFull && s.journalFull !== s.journal && !conflictedFields.has("journal") && !conflictedFields.has("journalFull") ? ["journalFull" as const] : []),
    ...(s.year && !conflictedFields.has("year") ? ["year" as const] : []),
    ...(s.volume && !conflictedFields.has("volume") ? ["volume" as const] : []),
    ...(s.issue && !conflictedFields.has("issue") ? ["issue" as const] : []),
    ...(s.pages && !conflictedFields.has("pages") ? ["pages" as const] : []),
    ...(s.doi && !conflictedFields.has("doi") ? ["doi" as const] : []),
    ...(s.pubTypes.length && !conflictedFields.has("pubTypes") ? ["pubTypes" as const] : []),
  ];
  return (
    <article className="rounded-lg border bg-card p-4 md:p-5">
      <div className="flex gap-3">
        <h3 className="flex-1 text-base font-semibold leading-snug md:text-lg">{conflictedFields.has("title") ? "Title withheld — source records disagree" : s.title}</h3>
        {auth.status === "authenticated" ? (
          <Button onClick={save} disabled={saving || s.identityStatus === "unresolved"} aria-label={saved ? "Unsave study" : "Save Study"} aria-pressed={saved} variant={saved ? "secondary" : "outline"} size="sm" className="h-fit shrink-0 px-2 py-2" title={s.identityStatus === "unresolved" ? "This source record has an unresolved identity conflict and cannot be saved as a verified study." : saved ? "Remove from Saved References" : "Save to Saved References"}>
            {saved ? <BookmarkCheck /> : <Bookmark />}<span>{saved ? "Saved" : "Save Study"}</span>
          </Button>
        ) : (
          <Link to="/auth" className="inline-flex h-fit shrink-0 items-center gap-2 rounded-md border px-2 py-2 text-sm font-medium" aria-label="Sign in to save study" title="Sign in to save this study to your private references">
            <Bookmark /><span>Sign in to save</span>
          </Link>
        )}
      </div>
      {saveError && <p role="alert" className="mt-2 text-xs text-destructive">{saveError} <Link to="/auth" className="underline">Sign in</Link></p>}
      <div className="mt-2 flex flex-wrap items-center gap-2"><Button variant={guestSelected ? "secondary" : "outline"} size="sm" onClick={() => toggleGuestComparison(s)} disabled={!guestSelected && guestComparison.length >= guestComparisonLimit} aria-pressed={guestSelected}><GitCompare />{guestSelected ? "Remove from temporary comparison" : "Add to temporary comparison"}</Button><span className="text-xs text-muted-foreground">Temporary · up to {guestComparisonLimit} studies · not saved</span></div>
      <p className="mt-1 text-sm text-muted-foreground">{authors || "No authors listed"}</p>
      {s.identityStatus === "unresolved" && <p role="status" className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">Unresolved identity conflict: this provider record is preserved for review and is not linked to a verified PMID publication.</p>}
      {s.metadataConflicts?.length ? (
        <div role="status" aria-label="Metadata conflict warning" className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          {s.metadataConflicts.includes("doi") ? <p>Conflicting DOI values were withheld; no DOI is displayed for this record. Verify the original source records before using a DOI citation.</p> : null}
          {s.metadataConflicts.some((field) => field !== "doi") ? <p>{s.metadataConflicts.some((field) => field !== "doi") ? `Source metadata disagreement: ${s.metadataConflicts.filter((field) => field !== "doi").map((field) => ({ title: "title", authors: "authors", journal: "journal", journalFull: "full journal name", year: "publication year", volume: "volume", issue: "issue", pages: "pages", pubTypes: "publication type" })[field]).join(", ")} differ between records sharing this identifier. Conflicting fields are withheld from display and citation exports until the original records are verified.` : ""}</p> : null}
        </div>
      ) : null}
      {s.editorialStatusChecked !== true || s.editorialFlags?.length ? (
        <div role="alert" className="mt-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm">
          <strong>{s.editorialStatusChecked === true ? "PubMed editorial notice — review required:" : "Editorial status not verified against PubMed:"}</strong>{" "}
          {s.editorialStatusChecked !== true ? <span> This record has not been checked against a current PubMed record; absence of a notice has not been established.</span> : null}
          {(s.editorialFlags ?? []).map((flag) => editorialFlagLabels[flag]).join(" ")}
          {s.editorialRelations?.some((relation) => relation.relatedPmid) ? (
            <span> Related PubMed records: {s.editorialRelations.filter((relation) => relation.relatedPmid).map((relation) => relation.type + " PMID " + relation.relatedPmid).join("; ")}.</span>
          ) : null}
          <span> Verify the linked notice before research use.</span>
        </div>
      ) : null}
      <div className="mt-2" aria-label="Metadata contributing records"><p className="mb-1 text-xs text-muted-foreground">Records contributing metadata (not field-by-field attribution):</p><div className="flex flex-wrap gap-1">{(s.metadataSources ?? [s.source ?? "PubMed"]).map((source) => <span key={source} className="rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">{source}</span>)}</div></div>
      <div className="mt-2 rounded-md border p-3 text-xs" aria-label="Field-level source attribution">
        <p className="mb-2 font-medium">Bibliographic field sources</p>
        <ul className="space-y-1">
          {populatedFields.map((field) => {
            const reference = s.fieldSources?.[field];
            const sourceUrl = verifiedStudyFieldSourceUrl(s, field);
            return (
              <li key={field} className="flex flex-wrap gap-x-1">
                <span className="text-muted-foreground">{fieldLabels[field]}:</span>
                {reference && sourceUrl ? (
                  <a className="font-medium text-accent underline" href={sourceUrl} target="_blank" rel="noreferrer">
                    {reference.provider} · {reference.identifierType.toUpperCase()}: {reference.identifier}
                  </a>
                ) : (
                  <span role="note" className="text-amber-700 dark:text-amber-300">Source attribution unavailable — verify against the original record.</span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {s.abstract.length > 0 && (
        abstractSourceUrl && s.abstractSource ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Abstract source record: <a className="font-medium text-accent underline" href={abstractSourceUrl} target="_blank" rel="noreferrer">{s.abstractSource.provider} · {s.abstractSource.identifierType.toUpperCase()}: {s.abstractSource.identifier}</a>
          </p>
        ) : (
          <p role="note" className="mt-2 text-xs text-amber-700 dark:text-amber-300">Abstract source attribution unavailable. Verify this text against the original record before using it as evidence.</p>
        )
      )}
      <p className="mt-1 text-sm"><span className="italic">{displayJournal}</span>{s.year && !conflictedFields.has("year") && ` · ${s.year}`}</p>
      {s.publicationDates && <div role="note" aria-label="Provider publication dates" className="mt-2 space-y-1 text-xs text-muted-foreground">
        <p>Publication dates by source (not interchangeable):</p>
        {s.publicationDates.pubmed?.journalIssue && <p>PubMed journal issue date: {formatPubMedPublicationDate(s.publicationDates.pubmed.journalIssue)}</p>}
        {(s.publicationDates.pubmed?.articleDates ?? []).map((date, index) => <p key={`pm-date-${index}`}>PubMed article date: {formatPubMedPublicationDate(date)}</p>)}
        {(Object.entries(s.publicationDates.crossref ?? {}) as Array<[string, number[][]]>).map(([kind, dates]) => dates.map((parts, index) => <p key={`${kind}-${index}`}>Crossref {({published:"general publication date",publishedOnline:"online publication date",publishedPrint:"print publication date",issued:"issued date"} as Record<string,string>)[kind] ?? kind}: {parts.join("-")}</p>))}
        {conflictedFields.has("year") && <p role="alert">Publication year conflict: sources disagree. No single year is asserted as authoritative.</p>}
      </div>}
      {displayPubTypes.length ? displayPubTypes.filter((t) => t !== "Journal Article").slice(0, 3).map((t) => (
        <span key={t} className="mr-1 mt-2 inline-block rounded bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">{formatPublicationTypeLabel(t)}</span>
      )) : (
        <span className="mr-1 mt-2 inline-block rounded border px-2 py-0.5 text-xs text-muted-foreground">Publication type unclassified</span>
      )}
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
        {s.doi && !conflictedFields.has("doi") && verifiedStudyDoiUrl(s) && <span className="text-muted-foreground">DOI: {s.doi}</span>}
        {originalSourceUrl ? (
          <a className="inline-flex items-center gap-1 font-medium text-accent" href={originalSourceUrl} target="_blank" rel="noreferrer">
            View original source <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <span role="note" className="text-muted-foreground">Verified source link unavailable</span>
        )}
      </div>
    </article>
  );
}
