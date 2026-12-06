import type { Study } from "@/lib/pubmed";

function clean(value: string): string {
  return value.replace(/[\t\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function safeSourceUrl(study: Study): string {
  const candidate = study.sourceUrl
    || (/^\d+$/.test(study.pmid) ? \`https://pubmed.ncbi.nlm.nih.gov/\${study.pmid}/\`
      : study.doi ? \`https://doi.org/\${encodeURIComponent(clean(study.doi))}\` : "");
  if (!candidate) return "";
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

function risValue(value: string): string {
  return clean(value).replace(/\\/g, "\\\\");
}

export function toRis(studies: Study[]): string {
  return studies.map((study) => {
    const lines = ["TY  - JOUR"];
    for (const author of study.authors) if (clean(author)) lines.push(\`AU  - \${risValue(author)}\`);
    if (study.title) lines.push(\`TI  - \${risValue(study.title)}\`);
    if (study.journalFull || study.journal) lines.push(\`JO  - \${risValue(study.journalFull || study.journal)}\`);
    if (study.year) lines.push(\`PY  - \${risValue(study.year)}\`);
    if (study.volume) lines.push(\`VL  - \${risValue(study.volume)}\`);
    if (study.issue) lines.push(\`IS  - \${risValue(study.issue)}\`);
    if (study.pages) lines.push(\`SP  - \${risValue(study.pages)}\`);
    if (study.doi) lines.push(\`DO  - \${risValue(study.doi)}\`);
    const abstract = clean(study.abstract.map((part) => [part.label, part.text].filter(Boolean).join(": ")).join(" "));
    if (abstract) lines.push(\`AB  - \${risValue(abstract)}\`);
    if (/^\d+$/.test(study.pmid)) lines.push(\`AN  - PMID: \${study.pmid}\`);
    else if (study.pmid) lines.push(\`ID  - \${risValue(study.pmid)}\`);
    const url = safeSourceUrl(study);
    if (url) lines.push(\`UR  - \${risValue(url)}\`);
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
  const author = firstAuthor.replace(/[^\p{L}\p{N}]/gu, "") || "medresearch";
  const year = study.year.replace(/[^\d]/g, "") || "nd";
  const titleWord = clean(study.title).split(/\s+/)[0]?.replace(/[^\p{L}\p{N}]/gu, "") || "study";
  return \`\${author}\${year}\${titleWord}\${index + 1}\`;
}

export function toBibTeX(studies: Study[]): string {
  return studies.map((study, index) => {
    const fields: Array<[string, string]> = [];
    if (study.title) fields.push(["title", study.title]);
    if (study.authors.length) fields.push(["author", study.authors.join(" and ")]);
    if (study.journalFull || study.journal) fields.push(["journal", study.journalFull || study.journal]);
    if (study.year) fields.push(["year", study.year]);
    if (study.volume) fields.push(["volume", study.volume]);
    if (study.issue) fields.push(["number", study.issue]);
    if (study.pages) fields.push(["pages", study.pages]);
    if (study.doi) fields.push(["doi", study.doi]);
    const url = safeSourceUrl(study);
    if (url) fields.push(["url", url]);
    const abstract = clean(study.abstract.map((part) => [part.label, part.text].filter(Boolean).join(": ")).join(" "));
    if (abstract) fields.push(["abstract", abstract]);
    if (/^\d+$/.test(study.pmid)) fields.push(["pmid", study.pmid]);
    const body = fields.map(([key, value]) => \`  \${key} = {\${bibtexEscape(value)}}\`).join(",\n");
    return \`@article{\${bibtexKey(study, index)},\n\${body}\n}\`;
  }).join("\n\n");
}
