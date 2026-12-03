import type { Study } from "./pubmed";

const ENDPOINT = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";
const PAGE_SIZE_MAX = 10;

type EuropePMCRecord = {
  id?: string;
  source?: string;
  pmid?: string;
  pmcid?: string;
  doi?: string;
  title?: string;
  authorString?: string;
  authorList?: { author?: { fullName?: string }[] };
  journalTitle?: string;
  journalInfo?: { journal?: { title?: string; isoabbreviation?: string } };
  pubYear?: string;
  firstPublicationDate?: string;
  abstractText?: string;
  pubTypeList?: { pubType?: string[] };
  pageInfo?: string;
  issue?: string;
  volume?: string;
  fullTextUrlList?: { fullTextUrl?: { documentStyle?: string; site?: string; url?: string }[] };
};
type EuropePMCResponse = {
  hitCount?: number;
  nextCursorMark?: string;
  resultList?: { result?: EuropePMCRecord[] };
};

export type EuropePMCSearchResult = { total: number; studies: Study[]; nextCursorMark?: string };

function mapRecord(record: EuropePMCRecord): Study {
  const source = record.source || "EuropePMC";
  const id = [record.id, record.pmid, record.pmcid, record.doi]
    .find((value) => typeof value === "string" && value.trim())?.trim() || "";
  const fullText = record.fullTextUrlList?.fullTextUrl?.find((item) => item.url)?.url;
  const abstract = record.abstractText?.trim()
    ? [{ label: "", text: record.abstractText.trim() }]
    : [];
  const authors = record.authorList?.author?.map((author) => author.fullName || "").filter(Boolean)
    ?? (record.authorString ? record.authorString.split(",").map((name) => name.trim()).filter(Boolean) : []);
  return {
    pmid: record.pmid || "",
    title: record.title?.trim() || "(No title)",
    authors,
    journal: record.journalInfo?.journal?.isoabbreviation || record.journalTitle || record.journalInfo?.journal?.title || "",
    journalFull: record.journalInfo?.journal?.title || record.journalTitle || "",
    year: record.pubYear || "",
    publicationDate: record.firstPublicationDate || "",
    volume: record.volume || "",
    issue: record.issue || "",
    pages: record.pageInfo || "",
    doi: record.doi || "",
    abstract,
    pubTypes: record.pubTypeList?.pubType || [],
    source: "Europe PMC",
    ...(id ? { sourceId: `${source}:${id}` } : {}),
    pmcid: record.pmcid || "",
    url: record.pmid
      ? `https://pubmed.ncbi.nlm.nih.gov/${record.pmid}/`
      : record.pmcid
        ? `https://europepmc.org/article/PMC/${record.pmcid.replace(/^PMC/i, "")}`
        : id
          ? `https://europepmc.org/article/${encodeURIComponent(source)}/${encodeURIComponent(id)}`
          : "",
    sourceDatabases: ["Europe PMC"],
    sourceIdentifiers: id ? [{ source, id }] : [],
    fullTextUrl: fullText || "",
    fieldSources: {
      ...(record.title?.trim() ? { title: "Europe PMC" } : {}),
      ...(authors.length ? { authors: "Europe PMC" } : {}),
      ...(record.journalInfo?.journal?.isoabbreviation || record.journalTitle || record.journalInfo?.journal?.title ? { journal: "Europe PMC" } : {}),
      ...(record.journalInfo?.journal?.title || record.journalTitle ? { journalFull: "Europe PMC" } : {}),
      ...(record.pubYear ? { year: "Europe PMC" } : {}),
      ...(record.firstPublicationDate ? { publicationDate: "Europe PMC" } : {}),
      ...(record.volume ? { volume: "Europe PMC" } : {}),
      ...(record.issue ? { issue: "Europe PMC" } : {}),
      ...(record.pageInfo ? { pages: "Europe PMC" } : {}),
      ...(record.doi ? { doi: "Europe PMC" } : {}),
      ...(record.abstractText?.trim() ? { abstract: "Europe PMC" } : {}),
      ...(record.pubTypeList?.pubType?.length ? { pubTypes: "Europe PMC" } : {}),
      ...(record.pmcid ? { pmcid: "Europe PMC" } : {}),
      ...(fullText ? { fullTextUrl: "Europe PMC" } : {}),
    },
  };
}

export async function searchEuropePMC(query: string, start = 0, max = 10): Promise<EuropePMCSearchResult> {
  const pageSize = Math.max(1, Math.min(PAGE_SIZE_MAX, max));
  let cursorMark = "*";
  const pagesToSkip = Math.floor(start / pageSize);
  let payload: EuropePMCResponse | null = null;
  for (let page = 0; page <= pagesToSkip; page += 1) {
    const params = new URLSearchParams({
      query,
      format: "json",
      resultType: "core",
      pageSize: String(pageSize),
      cursorMark,
    });
    const response = await fetch(`${ENDPOINT}?${params}`, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`Europe PMC search failed (HTTP ${response.status}).`);
    payload = await response.json() as EuropePMCResponse;
    const next = payload.nextCursorMark;
    if (page < pagesToSkip && (!next || next === cursorMark)) {
      return { total: Number(payload.hitCount || 0), studies: [], nextCursorMark: next };
    }
    cursorMark = next || cursorMark;
  }
  return {
    total: Number(payload?.hitCount || 0),
    studies: (payload?.resultList?.result || []).map(mapRecord),
    nextCursorMark: payload?.nextCursorMark,
  };
}
