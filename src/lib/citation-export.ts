import { buildDoiResolverUrl, verifiedSourceRecordUrl, type Study } from "@/lib/pubmed";

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Export only a canonical identifier-derived link or a provider-verified record URL. */
function verifiedStudyUrl(study: Study): string {
  if (study.identityStatus !== "unresolved" && /^\\d+$/.test(study.pmid)) {
    return "https://pubmed.ncbi.nlm.nih.gov/" + study.pmid + "/";
  }
  const doi = study.doi?.trim().replace(/^doi:/i, "").replace(/^https?:\\/\\/(?:dx\\.)?doi\\.org\\//i, "") ?? "";
  if (study.identityStatus !== "unresolved" && /^10\\.\\d{4,9}\\/\\S+$/i.test(doi)) {
    return buildDoiResolverUrl(doi);
  }
  for (const reference of study.sourceReferences ?? []) {
    const verified = verifiedSourceRecordUrl(reference);
    if (verified) return verified;
  }
  return "";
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

export function toRis(studies: Study[]): string {
  return studies.map((study) => {
    const lines = ["TY  - JOUR"];
    for (const author of study.authors) if (clean(author)) lines.push(`AU  - ${risValue(exportAuthor(author))}`);
    if (study.title) lines.push(`TI  - ${risValue(study.title)}`);
    if (study.journalFull || study.journal) lines.push(`JO  - ${risValue(study.journalFull || study.journal)}`);
    if (study.year) lines.push(`PY  - ${risValue(study.year)}`);
    if (study.volume) lines.push(`VL  - ${risValue(study.volume)}`);
    if (study.issue) lines.push(`IS  - ${risValue(study.issue)}`);
    if (study.pages) {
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
    if (study.doi && study.identityStatus !== "unresolved") lines.push(`DO  - ${risValue(study.doi)}`);
    if (/^\d+$/.test(study.pmid)) lines.push(`AN  - PMID: ${study.pmid}`);
    else if (study.pmid) lines.push(`ID  - ${risValue(study.pmid)}`);
    const studyUrl = verifiedStudyUrl(study);
    if (studyUrl) lines.push(`UR  - ${risValue(studyUrl)}`);
    // Preserve provider provenance independently from the canonical merged ID.
    for (const reference of study.sourceReferences ?? []) {
      if (!reference.identifier) continue;
      lines.push(`N1  - Source record: ${risValue(reference.provider)}:${risValue(reference.identifierType)}:${risValue(reference.identifier)}`);
      const verifiedUrl = verifiedSourceRecordUrl(reference);
      if (verifiedUrl) lines.push(`N1  - Source record URL: ${risValue(reference.provider)}: ${risValue(verifiedUrl)}`);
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
  const firstAuthor = clean(study.authors[0] ?? "medresearch").split(/[\s,]+/)[0];
  const author = (firstAuthor ?? "medresearch").replace(/[^\p{L}\p{N}]/gu, "") || "medresearch";
  const year = study.year.replace(/[^\d]/g, "") || "nd";
  const titleWord = clean(study.title).split(/\s+/)[0]?.replace(/[^\p{L}\p{N}]/gu, "") || "study";
  return `${author}${year}${titleWord}${index + 1}`;
}

export function toBibTeX(studies: Study[]): string {
  return studies.map((study, index) => {
    const fields: Array<[string, string]> = [];
    if (study.title) fields.push(["title", study.title]);
    if (study.authors.length) fields.push(["author", study.authors.map(exportAuthor).join(" and ")]);
    if (study.journalFull || study.journal) fields.push(["journal", study.journalFull || study.journal]);
    if (study.year) fields.push(["year", study.year]);
    if (study.volume) fields.push(["volume", study.volume]);
    if (study.issue) fields.push(["number", study.issue]);
    if (study.pages) fields.push(["pages", study.pages]);
    if (study.doi && study.identityStatus !== "unresolved") fields.push(["doi", study.doi]);
    const studyUrl = verifiedStudyUrl(study);
    if (studyUrl) fields.push(["url", studyUrl]);
    const provenance = (study.sourceReferences ?? [])
      .filter((reference) => reference.identifier)
      .map((reference) => `${reference.provider}:${reference.identifierType}:${reference.identifier}`)
      .join("; ");
    const recordUrls = (study.sourceReferences ?? [])
      .map((reference) => ({ provider: reference.provider, url: verifiedSourceRecordUrl(reference) }))
      .filter((reference) => reference.url)
      .map((reference) => `${reference.provider}: ${reference.url}`)
      .join("; ");
    const notes = [
      ...(study.identityStatus === "unresolved" ? ["Identity unresolved; verify before citation."] : []),
      ...(provenance ? ["Source records: " + provenance] : []),
      ...(recordUrls ? ["Source record URLs: " + recordUrls] : []),
    ];
    if (notes.length) fields.push(["note", notes.join("; ")]);
    if (/^\d+$/.test(study.pmid)) {
      fields.push(["pmid", study.pmid]);
    } else if (/^PMCID:/i.test(study.pmid)) {
      const rawPmcid = study.pmid.slice("PMCID:".length).trim();
      const pmcid = rawPmcid.match(/(?:^|[/:])(PMC\d+)(?:\/|$)/i)?.[1]?.toUpperCase();
      if (pmcid) fields.push(["pmcid", pmcid]);
      else if (rawPmcid) fields.push(["note", "MedResearch source ID: " + study.pmid]);
    } else if (study.pmid && (!/^DOI:/i.test(study.pmid) || study.identityStatus === "unresolved")) {
      // Preserve unresolved provider identity as provenance, not as a verified DOI.
      const prefix = study.identityStatus === "unresolved" ? "Unresolved source ID: " : "MedResearch source ID: ";
      fields.push(["note", prefix + study.pmid]);
    }
    const body = fields.map(([key, value]) => `  ${key} = {${bibtexEscape(value)}}`).join(",\n");
    return `@article{${bibtexKey(study, index)},\n${body}\n}`;
  }).join("\n\n");
}
