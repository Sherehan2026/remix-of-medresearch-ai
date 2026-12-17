import { verifiedStudyDoiUrl, verifiedStudyPrimarySourceUrl, verifiedSourceRecordUrl, type Study } from "@/lib/pubmed";

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Use the same provider-verified primary link shown in the study interface. */
function verifiedStudyUrl(study: Study): string {
  return verifiedStudyPrimarySourceUrl(study);
}

/** Conflicted metadata must not be exported as if one provider's value were authoritative. */
function hasMetadataConflict(study: Study, ...fields: NonNullable<Study["metadataConflicts"]>): boolean {
  return fields.some((field) => Boolean(field && study.metadataConflicts?.includes(field)));
}

function risValue(value: string): string {
  return clean(value).replace(/[\r\n]+/g, " ").replace(/\\/g, "\\\\");
}

// Convert common "Family INITIALS" records into an explicit BibTeX/RIS
// family/given boundary. Keep already structured and full-name forms intact.
function exportAuthor(value: string): string {
  const author = clean(value);
  if (author.includes(",")) return author;
  const initials = author.match(/^(.+?)\s+((?:[A-Z]\.?){1,8})$/);
  return initials ? `${initials[1]}, ${initials[2]}` : author;
}

type ExportPublicationType = { ris: string; bibtex: string };

/**
 * Map only explicit, recognized provider publication types to bibliographic
 * item types. Missing, unknown, or conflicting types remain generic rather
 * than being guessed as journal articles.
 */
function exportPublicationType(study: Study): ExportPublicationType {
  if (hasMetadataConflict(study, "pubTypes")) return { ris: "GEN", bibtex: "misc" };

  const categories = new Set<string>();
  for (const raw of study.pubTypes) {
    const type = clean(raw).toLowerCase().replace(/[_\s]+/g, "-");
    if (!type) continue;
    if ([
      "journal-article", "article", "review", "systematic-review", "meta-analysis",
      "randomized-controlled-trial", "clinical-trial", "controlled-clinical-trial",
      "editorial", "letter", "comment", "case-report", "case-reports",
      "observational-study", "published-erratum", "correction", "retraction-of-publication",
      "expression-of-concern",
    ].includes(type)) categories.add("article");
    else if (["book", "monograph", "edited-book", "reference-book"].includes(type)) categories.add("book");
    else if (["book-chapter", "chapter", "reference-entry"].includes(type)) categories.add("chapter");
    else if (["proceedings-article", "conference-paper", "conference-proceeding"].includes(type)) categories.add("conference");
    else if (["dataset", "data-set"].includes(type)) categories.add("dataset");
    else if (["preprint", "posted-content", "working-paper", "unpublished"].includes(type)) categories.add("unpublished");
    else if (["report", "technical-report"].includes(type)) categories.add("report");
    else if (["thesis", "dissertation"].includes(type)) categories.add("thesis");
  }

  if (categories.size !== 1) return { ris: "GEN", bibtex: "misc" };
  switch ([...categories][0]) {
    case "article": return { ris: "JOUR", bibtex: "article" };
    case "book": return { ris: "BOOK", bibtex: "book" };
    case "chapter": return { ris: "CHAP", bibtex: "incollection" };
    case "conference": return { ris: "CPAPER", bibtex: "inproceedings" };
    case "dataset": return { ris: "DATA", bibtex: "misc" };
    case "unpublished": return { ris: "UNPB", bibtex: "unpublished" };
    case "report": return { ris: "RPRT", bibtex: "techreport" };
    case "thesis": return { ris: "THES", bibtex: "misc" };
    default: return { ris: "GEN", bibtex: "misc" };
  }
}

export function toRis(studies: Study[]): string {
  return studies.map((study) => {
    const publicationType = exportPublicationType(study);
    const lines = [`TY  - ${publicationType.ris}`];
    if (!hasMetadataConflict(study, "authors")) {
      for (const author of study.authors) if (clean(author)) lines.push(`AU  - ${risValue(exportAuthor(author))}`);
    }
    if (study.title && !hasMetadataConflict(study, "title")) lines.push(`TI  - ${risValue(study.title)}`);
    const journal = !hasMetadataConflict(study, "journalFull", "journal")
      ? study.journalFull || study.journal
      : "";
    if (journal && publicationType.ris === "JOUR") lines.push(`JO  - ${risValue(journal)}`);
    if (study.year && !hasMetadataConflict(study, "year")) lines.push(`PY  - ${risValue(study.year)}`);
    if (study.volume && !hasMetadataConflict(study, "volume")) lines.push(`VL  - ${risValue(study.volume)}`);
    if (study.issue && !hasMetadataConflict(study, "issue")) lines.push(`IS  - ${risValue(study.issue)}`);
    if (study.pages && !hasMetadataConflict(study, "pages")) {
      // RIS uses separate start/end page fields for ranged pagination.
      const pageRange = clean(study.pages).match(/^(.+?)\s*[-–—]\s*(.+)$/);
      if (pageRange) {
        lines.push(`SP  - ${risValue(pageRange[1] ?? "")}`);
        lines.push(`EP  - ${risValue(pageRange[2] ?? "")}`);
      } else {
        lines.push(`SP  - ${risValue(study.pages)}`);
      }
    }
    // Never export a DOI from a record whose identity is explicitly unresolved.
    if (!hasMetadataConflict(study, "doi") && verifiedStudyDoiUrl(study)) lines.push(`DO  - ${risValue(study.doi)}`);
    if (study.identityStatus !== "unresolved" && /^\d+$/.test(study.pmid)) lines.push(`AN  - PMID: ${study.pmid}`);
    else if (study.pmid) lines.push(`ID  - ${risValue(study.pmid)}`);
    const studyUrl = verifiedStudyUrl(study);
    if (studyUrl) lines.push(`UR  - ${risValue(studyUrl)}`);
    // Preserve provider provenance independently from the canonical merged ID.
    for (const reference of study.sourceReferences ?? []) {
      if (!reference.identifier || (hasMetadataConflict(study, "doi") && reference.identifierType === "doi")) continue;
      const verifiedUrl = verifiedSourceRecordUrl(reference);
      // Do not label an identifier as source provenance unless its provider,
      // identifier type, identifier and canonical record URL validate together.
      if (!verifiedUrl) continue;
      lines.push(`N1  - Source record: ${risValue(reference.provider)}:${risValue(reference.identifierType)}:${risValue(reference.identifier)}`);
      lines.push(`N1  - Source record URL: ${risValue(reference.provider)}: ${risValue(verifiedUrl)}`);
    }
    for (const [provider, dates] of Object.entries(study.publicationDates ?? {})) {
      if (provider === "pubmed") {
        if (dates?.journalIssue) {
          const date = [dates.journalIssue.year, dates.journalIssue.month, dates.journalIssue.day].filter(Boolean).join(" ") || dates.journalIssue.medlineDate || "Date not supplied";
          lines.push(`N1  - PubMed journal issue date: ${risValue(date)}`);
        }
        for (const date of dates?.articleDates ?? []) {
          const value = [date.year, date.month, date.day].filter(Boolean).join(" ") || date.medlineDate || "Date not supplied";
          lines.push(`N1  - PubMed article date: ${risValue(value)}`);
        }
      } else if (dates) {
        for (const [kind, parts] of Object.entries(dates)) {
          for (const part of parts ?? []) lines.push(`N1  - Crossref ${risValue(kind)} date: ${risValue(part.join("-"))}`);
        }
      }
    }
    if (hasMetadataConflict(study, "year")) {
      lines.push("N1  - Publication year conflict: source years disagree; no authoritative year selected.");
    }
    if (study.identityStatus === "unresolved") lines.push("N1  - Identity unresolved; verify before citation.");
    lines.push("ER  - ");
    return lines.join("\n");
  }).join("\n\n");
}

function bibtexEscape(value: string): string {
  const replacements: Record<string, string> = {
    "\\": "\\textbackslash{}",
    "{": "\\{",
    "}": "\\}",
    "%": "\\%",
    "&": "\\&",
    "#": "\\#",
    "_": "\\_",
    "$": "\\$",
    "^": "\\textasciicircum{}",
    "~": "\\textasciitilde{}",
  };
  return clean(value).replace(/[\\{}%&#_$^~]/g, (character) => replacements[character] ?? character);
}
function bibtexKey(study: Study, index: number): string {
  const conflicts = new Set(study.metadataConflicts ?? []);
  const firstAuthor = conflicts.has("authors") ? "" : clean(study.authors[0] ?? "").split(/[\s,]+/)[0] ?? "";
  const author = firstAuthor.replace(/[^\p{L}\p{N}]/gu, "") || "medresearch";
  const year = conflicts.has("year") ? "nd" : study.year.replace(/[^\d]/g, "") || "nd";
  const titleWord = conflicts.has("title") ? "study" : clean(study.title).split(/\s+/)[0]?.replace(/[^\p{L}\p{N}]/gu, "") || "study";
  return `${author}${year}${titleWord}${index + 1}`;
}

export function toBibTeX(studies: Study[]): string {
  return studies.map((study, index) => {
    const publicationType = exportPublicationType(study);
    const fields: Array<[string, string]> = [];
    if (study.title && !hasMetadataConflict(study, "title")) fields.push(["title", study.title]);
    if (study.authors.length && !hasMetadataConflict(study, "authors")) fields.push(["author", study.authors.map(exportAuthor).join(" and ")]);
    const journal = !hasMetadataConflict(study, "journalFull", "journal")
      ? study.journalFull || study.journal
      : "";
    if (journal && publicationType.bibtex === "article") fields.push(["journal", journal]);
    if (study.year && !hasMetadataConflict(study, "year")) fields.push(["year", study.year]);
    if (study.volume && !hasMetadataConflict(study, "volume")) fields.push(["volume", study.volume]);
    if (study.issue && !hasMetadataConflict(study, "issue")) fields.push(["number", study.issue]);
    if (study.pages && !hasMetadataConflict(study, "pages")) fields.push(["pages", study.pages]);
    if (!hasMetadataConflict(study, "doi") && verifiedStudyDoiUrl(study)) fields.push(["doi", study.doi]);
    const studyUrl = verifiedStudyUrl(study);
    if (studyUrl) fields.push(["url", studyUrl]);
    const verifiedReferences = (study.sourceReferences ?? [])
      .filter((reference) => reference.identifier
        && !(hasMetadataConflict(study, "doi") && reference.identifierType === "doi"))
      .map((reference) => ({ reference, url: verifiedSourceRecordUrl(reference) }))
      .filter((item) => Boolean(item.url));
    const provenance = verifiedReferences
      .map(({ reference }) => `${reference.provider}:${reference.identifierType}:${reference.identifier}`)
      .join("; ");
    const recordUrls = verifiedReferences
      .map(({ reference, url }) => `${reference.provider}: ${url}`)
      .join("; ");
    const notes = [
      ...(study.identityStatus === "unresolved" ? ["Identity unresolved; verify before citation."] : []),
      ...(provenance ? ["Source records: " + provenance] : []),
      ...(recordUrls ? ["Source record URLs: " + recordUrls] : []),
    ];
    if (study.identityStatus !== "unresolved" && /^\d+$/.test(study.pmid)) {
      fields.push(["pmid", study.pmid]);
    } else if (study.identityStatus !== "unresolved" && /^PMCID:/i.test(study.pmid)) {
      const rawPmcid = study.pmid.slice("PMCID:".length).trim();
      const pmcid = rawPmcid.match(/(?:^|[/:])(PMC\d+)(?:\/|$)/i)?.[1]?.toUpperCase();
      if (pmcid) fields.push(["pmcid", pmcid]);
      else if (rawPmcid) notes.push("MedResearch source ID: " + study.pmid);
    } else if (study.pmid && (!/^DOI:/i.test(study.pmid) || study.identityStatus === "unresolved")) {
      // Preserve unresolved provider identity as provenance, not as a verified DOI.
      const prefix = study.identityStatus === "unresolved" ? "Unresolved source ID: " : "MedResearch source ID: ";
      notes.push(prefix + study.pmid);
    }
    // BibTeX permits one note field per entry; aggregate all provenance into it.
    if (notes.length) fields.push(["note", notes.join("; ")]);
    const body = fields.map(([key, value]) => `  ${key} = {${bibtexEscape(value)}}`).join(",\n");
    return `@${publicationType.bibtex}{${bibtexKey(study, index)},\n${body}\n}`;
  }).join("\n\n");
}
