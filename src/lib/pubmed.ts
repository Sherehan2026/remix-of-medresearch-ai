// Client-side access to the free NCBI PubMed E-utilities API.
const BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const TOOL = "tool=medresearch-ai";

export type Study = {
  pmid: string;
  title: string;
  authors: string[];
  journal: string;
  journalFull: string;
  year: string;
  publicationDate?: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  abstract: { label: string; text: string }[];
  pubTypes: string[];
  source?: "PubMed" | "Europe PMC" | "Crossref" | "OpenAlex" | string;
  sourceId?: string;
  pmcid?: string;
  url?: string;
  sourceDatabases?: string[];
  sourceIdentifiers?: { source: string; id: string }[];
  fullTextUrl?: string;
  fieldSources?: Partial<Record<"title" | "authors" | "journal" | "journalFull" | "year" | "publicationDate" | "volume" | "issue" | "pages" | "doi" | "abstract" | "pubTypes" | "pmcid" | "fullTextUrl", string>>;
};

export type SearchResult = { total: number; studies: Study[]; usedTerm?: string; broadened?: boolean };

const STOP = new Set(["the", "a", "an", "of", "in", "on", "for", "and", "or", "not", "with", "to", "by", "vs", "versus", "is", "are", "does", "do", "what", "how", "effect", "effects", "patients"]);

export function broaderQueries(term: string): string[] {
  const plain = term.replace(/\[[^\]]*\]/g, " ").replace(/["()*]/g, " ").replace(/\b(AND|OR|NOT)\b/g, " ").replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
  const words = plain.split(" ").filter((w) => w.length > 1 && !STOP.has(w.toLowerCase()));
  const out: string[] = [];
  const add = (q: string) => { if (q && q !== term.trim() && !out.includes(q)) out.push(q); };
  add(words.join(" "));
  if (words.length > 2) add(words.slice(0, Math.ceil(words.length / 2) + 1).join(" "));
  if (words.length > 1) add(words.map((w) => `${w}[tiab]`).join(" OR "));
  return out;
}

async function esearch(term: string, start: number, max: number) {
  const q = new URLSearchParams({ db: "pubmed", term, retmode: "json", retstart: String(start), retmax: String(max), sort: "relevance" });
  const res = await fetch(`${BASE}/esearch.fcgi?${q}&${TOOL}`);
  if (!res.ok) throw new Error(`PubMed search failed (HTTP ${res.status}). Please try again.`);
  const data = await res.json();
  return { ids: (data?.esearchresult?.idlist ?? []) as string[], total: Number(data?.esearchresult?.count ?? 0) };
}

export async function searchPubMed(term: string, start = 0, max = 10): Promise<SearchResult> {
  let used = term;
  let r = await esearch(term, start, max);
  if (r.total === 0) {
    for (const alt of broaderQueries(term)) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const b = await esearch(alt, start, max);
      if (b.total > 0) { r = b; used = alt; break; }
    }
  }
  const broadened = used !== term;
  if (!r.ids.length) return { total: r.total, studies: [], usedTerm: used, broadened };
  return { total: r.total, studies: await fetchStudies(r.ids), usedTerm: used, broadened };
}

export async function fetchStudies(ids: string[]): Promise<Study[]> {
  const res = await fetch(`${BASE}/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(",")}&${TOOL}`);
  if (!res.ok) throw new Error(`Could not load study details (HTTP ${res.status}).`);
  const doc = new DOMParser().parseFromString(await res.text(), "text/xml");
  const txt = (el: Element | null | undefined, sel: string) => el?.querySelector(sel)?.textContent?.trim() ?? "";
  return Array.from(doc.querySelectorAll("PubmedArticle")).map((a) => {
    const art = a.querySelector("Article");
    const pd = art?.querySelector("JournalIssue PubDate");
    const year = txt(pd, "Year") || (txt(pd, "MedlineDate").match(/\d{4}/)?.[0] ?? "");
    const authors = Array.from(art?.querySelectorAll("AuthorList Author") ?? []).map((au) => {
      const coll = txt(au, "CollectiveName");
      return coll || `${txt(au, "LastName")} ${txt(au, "Initials")}`.trim();
    }).filter(Boolean);
    const doi = Array.from(a.querySelectorAll("PubmedData ArticleIdList ArticleId")).find((e) => e.getAttribute("IdType") === "doi")?.textContent?.trim()
      ?? Array.from(art?.querySelectorAll("ELocationID") ?? []).find((e) => e.getAttribute("EIdType") === "doi")?.textContent?.trim() ?? "";
    const pmid = txt(a, "MedlineCitation > PMID");
    const pmcidRaw = Array.from(a.querySelectorAll("PubmedData ArticleIdList ArticleId"))
      .find((e) => e.getAttribute("IdType") === "pmc")?.textContent?.trim() ?? "";
    const pmcid = pmcidRaw ? (pmcidRaw.toUpperCase().startsWith("PMC") ? pmcidRaw.toUpperCase() : `PMC${pmcidRaw}`) : "";
    const abstract = Array.from(art?.querySelectorAll("Abstract AbstractText") ?? []).map((e) => ({ label: e.getAttribute("Label") ?? "", text: e.textContent?.trim() ?? "" }));
    const pubTypes = Array.from(art?.querySelectorAll("PublicationTypeList PublicationType") ?? []).map((e) => e.textContent ?? "");
    return {
      pmid, title: art?.querySelector("ArticleTitle")?.textContent?.trim() ?? "(No title)", authors,
      journal: txt(art, "Journal ISOAbbreviation") || txt(art, "Journal Title"), journalFull: txt(art, "Journal Title"),
      year, volume: txt(art, "JournalIssue Volume"), issue: txt(art, "JournalIssue Issue"), pages: txt(art, "Pagination MedlinePgn"),
      doi, abstract, pubTypes, pmcid,
      source: "PubMed", sourceId: pmid, url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`, sourceDatabases: ["PubMed"],
      sourceIdentifiers: [
        ...(pmid ? [{ source: "PubMed", id: pmid }] : []),
        ...(pmcid ? [{ source: "PMC", id: pmcid }] : []),
      ],
      fieldSources: {
        title: "PubMed", ...(authors.length ? { authors: "PubMed" } : {}),
        ...(txt(art, "Journal ISOAbbreviation") || txt(art, "Journal Title") ? { journal: "PubMed" } : {}),
        ...(txt(art, "Journal Title") ? { journalFull: "PubMed" } : {}),
        ...(year ? { year: "PubMed" } : {}),
        ...(txt(art, "JournalIssue Volume") ? { volume: "PubMed" } : {}),
        ...(txt(art, "JournalIssue Issue") ? { issue: "PubMed" } : {}),
        ...(txt(art, "Pagination MedlinePgn") ? { pages: "PubMed" } : {}),
        ...(doi ? { doi: "PubMed" } : {}),
        ...(abstract.length ? { abstract: "PubMed" } : {}),
        ...(pubTypes.length ? { pubTypes: "PubMed" } : {}),
        ...(pmcid ? { pmcid: "PubMed" } : {}),
      },
    };
  });
}

export function vancouver(s: Study): string {
  const au = s.authors.length > 6 ? `${s.authors.slice(0, 6).join(", ")}, et al.` : s.authors.join(", ");
  const title = s.title.replace(/\.$/, "");
  let src = `${s.journal.replace(/\.$/, "")}. ${s.year}`;
  if (s.volume) src += `;${s.volume}`;
  if (s.issue) src += `(${s.issue})`;
  if (s.pages) src += `:${s.pages}`;
  const ids = [s.pmid ? `PMID: ${s.pmid}.` : "", s.pmcid ? `PMCID: ${s.pmcid}.` : ""].filter(Boolean).join(" ");
  return `${au ? au + ". " : ""}${title}. ${src}.${s.doi ? ` doi:${s.doi}.` : ""}${ids ? " " + ids : ""}`;
}
