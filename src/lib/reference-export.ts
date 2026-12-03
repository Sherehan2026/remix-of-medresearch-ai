import type { Study } from "./pubmed";

export type ExportableStudy = Study & {
  source?: string;
  sourcesFoundIn?: string[];
  sourceId?: string;
  recordType?: string;
  url?: string;
  contentLabel?: string;
};

const clean = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const risValue = (value: string): string => value.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
const bibValue = (value: string): string => value
  .replace(/[\\{}#$%&_~^]/g, (character) => ({
    "\\": "\\textbackslash{}",
    "{": "\\{",
    "}": "\\}",
    "#": "\\#",
    "$": "\\$",
    "%": "\\%",
    "&": "\\&",
    "_": "\\_",
    "~": "\\textasciitilde{}",
    "^": "\\textasciicircum{}",
  })[character] ?? character)
  .replace(/\s+/g, " ")
  .trim();

function identifier(s: ExportableStudy): string {
  const pmid = /^\d+$/.test(s.pmid) ? `PMID:${s.pmid}` : "";
  return pmid || clean(s.sourceId) || clean(s.pmid);
}

export function toRis(studies: ExportableStudy[]): string {
  return studies.map((s) => {
    const registry = s.recordType === "clinical-trial-registry" || s.pmid.startsWith("NCT:");
    const lines = [`TY  - ${registry ? "ELEC" : "JOUR"}`];
    if (s.title) lines.push(`TI  - ${risValue(s.title)}`);
    for (const author of s.authors ?? []) if (author.trim()) lines.push(`AU  - ${risValue(author)}`);
    if (s.journalFull || s.journal) lines.push(`T2  - ${risValue(s.journalFull || s.journal)}`);
    if (s.year) lines.push(`PY  - ${risValue(s.year)}`);
    if (s.volume) lines.push(`VL  - ${risValue(s.volume)}`);
    if (s.issue) lines.push(`IS  - ${risValue(s.issue)}`);
    if (s.pages) lines.push(`SP  - ${risValue(s.pages)}`);
    if (s.doi) lines.push(`DO  - ${risValue(s.doi)}`);
    if (s.url) lines.push(`UR  - ${risValue(s.url)}`);
    const abstract = (s.abstract ?? []).map((part) => part.text).filter(Boolean).join("\n\n");
    if (abstract) lines.push(`${registry || s.contentLabel === "Registry summary" ? "N1" : "AB"}  - ${risValue(abstract)}`);
    const id = identifier(s);
    if (id) lines.push(`ID  - ${risValue(id)}`);
    for (const source of s.sourcesFoundIn ?? (s.source ? [s.source] : [])) lines.push(`DB  - ${risValue(source)}`);
    lines.push("ER  - ");
    return lines.join("\n");
  }).join("\n\n") + (studies.length ? "\n" : "");
}

export function toBibTeX(studies: ExportableStudy[]): string {
  return studies.map((s, index) => {
    const registry = s.recordType === "clinical-trial-registry" || s.pmid.startsWith("NCT:");
    const firstAuthor = (s.authors?.[0] ?? "MedResearch").split(/\s+/).pop() || "MedResearch";
    const year = s.year || "nd";
    const slug = (s.title || "record").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 18) || "record";
    const key = `${firstAuthor.replace(/[^a-z0-9]/gi, "")}${year}${slug}${index + 1}`;
    const fields: [string, string][] = [];
    if (s.title) fields.push(["title", s.title]);
    if (s.authors?.length) fields.push(["author", s.authors.join(" and ")]);
    if (s.journalFull || s.journal) fields.push([registry ? "howpublished" : "journal", s.journalFull || s.journal]);
    if (s.year) fields.push(["year", s.year]);
    if (s.volume) fields.push(["volume", s.volume]);
    if (s.issue) fields.push(["number", s.issue]);
    if (s.pages) fields.push(["pages", s.pages]);
    if (s.doi) fields.push(["doi", s.doi]);
    if (s.url) fields.push(["url", s.url]);
    const abstract = (s.abstract ?? []).map((part) => part.text).filter(Boolean).join(" ");
    if (abstract && !registry && s.contentLabel !== "Registry summary") fields.push(["abstract", abstract]);
    const id = identifier(s);
    const sources = s.sourcesFoundIn?.length ? s.sourcesFoundIn : s.source ? [s.source] : [];
    const note = [registry || s.contentLabel === "Registry summary" ? abstract : "", id, sources.length ? `Sources: ${sources.join(", ")}` : ""].filter(Boolean).join("; ");
    if (note) fields.push(["note", note]);
    return `@${registry ? "misc" : "article"}{${key},\n${fields.map(([name, value]) => `  ${name} = {${bibValue(value)}}`).join(",\n")}\n}`;
  }).join("\n\n") + (studies.length ? "\n" : "");
}
