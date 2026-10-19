// Client-side access to the free NCBI PubMed E-utilities API (CORS-enabled, no key required).
const BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const TOOL = "tool=medresearch-ai";

export type Study = {
  pmid: string;
  title: string;
  authors: string[]; // Vancouver form: "Smith AB"
  journal: string; // ISO abbreviation when available
  journalFull: string;
  year: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  abstract: { label: string; text: string }[];
  pubTypes: string[];
};

export type SearchResult = { total: number; studies: Study[] };

export async function searchPubMed(term: string, start = 0, max = 10): Promise<SearchResult> {
  const q = new URLSearchParams({
    db: "pubmed",
    term,
    retmode: "json",
    retstart: String(start),
    retmax: String(max),
    sort: "relevance",
  });
  const res = await fetch(`${BASE}/esearch.fcgi?${q}&${TOOL}`);
  if (!res.ok) throw new Error(`PubMed search failed (HTTP ${res.status}). Please try again.`);
  const data = await res.json();
  const ids: string[] = data?.esearchresult?.idlist ?? [];
  const total = Number(data?.esearchresult?.count ?? 0);
  if (!ids.length) return { total, studies: [] };
  return { total, studies: await fetchStudies(ids) };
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
    const doi =
      Array.from(a.querySelectorAll("PubmedData ArticleIdList ArticleId")).find((e) => e.getAttribute("IdType") === "doi")?.textContent?.trim() ??
      Array.from(art?.querySelectorAll("ELocationID") ?? []).find((e) => e.getAttribute("EIdType") === "doi")?.textContent?.trim() ?? "";
    return {
      pmid: txt(a, "MedlineCitation > PMID"),
      title: art?.querySelector("ArticleTitle")?.textContent?.trim() ?? "(No title)",
      authors,
      journal: txt(art, "Journal ISOAbbreviation") || txt(art, "Journal Title"),
      journalFull: txt(art, "Journal Title"),
      year,
      volume: txt(art, "JournalIssue Volume"),
      issue: txt(art, "JournalIssue Issue"),
      pages: txt(art, "Pagination MedlinePgn"),
      doi,
      abstract: Array.from(art?.querySelectorAll("Abstract AbstractText") ?? []).map((e) => ({
        label: e.getAttribute("Label") ?? "",
        text: e.textContent?.trim() ?? "",
      })),
      pubTypes: Array.from(art?.querySelectorAll("PublicationTypeList PublicationType") ?? []).map((e) => e.textContent ?? ""),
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
  return `${au ? au + ". " : ""}${title}. ${src}.${s.doi ? ` doi:${s.doi}.` : ""} PMID: ${s.pmid}.`;
}
