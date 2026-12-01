import type { Study } from "./pubmed";

export type LiteratureSource = "PubMed" | "Europe PMC" | "OpenAlex" | "Crossref" | "ClinicalTrials.gov";
export type EvidenceRecordType = "published-article" | "systematic-review" | "clinical-trial-registry" | "other";
export type AbstractAvailability = "available" | "unavailable";
export type StudyField = "title" | "authors" | "journal" | "journalFull" | "year" | "doi" | "abstract" | "pubTypes" | "volume" | "issue" | "pages" | "url" | "fullTextLinkAvailable";
export type UnifiedStudy = Study & {
  fieldSources?: Partial<Record<StudyField, LiteratureSource>>;
  source: LiteratureSource;
  sourcesFoundIn?: LiteratureSource[];
  sourceId: string;
  url: string;
  recordType?: EvidenceRecordType;
  abstractAvailability?: AbstractAvailability;
  fullTextLinkAvailable?: boolean;
  contentLabel?: "Abstract" | "Registry summary";
};
export type SourceStatus = { source: LiteratureSource; status: "ok" | "error"; total: number; error?: string; queryNote?: string };
export type UnifiedSearchResult = { total: number; studies: UnifiedStudy[]; sources: SourceStatus[] };

const json = async (url: URL): Promise<any> => {
  const response = await fetch(url.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};
const clean = (value: unknown): string => typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
const yearOf = (value: unknown): string => {
  const match = String(value ?? "").match(/\b(19|20)\d{2}\b/);
  return match?.[0] ?? "";
};
const emptyStudy = (id: string, title: string, source: LiteratureSource, url: string): UnifiedStudy => ({
  pmid: id, sourceId: id, source, sourcesFoundIn: [source], url, title: title || "Untitled record", authors: [], journal: "", journalFull: "",
  year: "", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [],
  recordType: source === "ClinicalTrials.gov" ? "clinical-trial-registry" : "published-article",
  abstractAvailability: "unavailable",
});
const normalizedTitle = (title: string) => title.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const normalizeDoi = (doi: string) => doi.toLowerCase().trim().replace(/^https?:\/\/(dx\.)?doi\.org\//, "").replace(/^doi:\s*/, "").replace(/[.,;:)\]]+$/, "");

function classifyRecordType(types: string[], source: LiteratureSource): EvidenceRecordType {
  if (source === "ClinicalTrials.gov") return "clinical-trial-registry";
  const normalized = types.join(" ").toLowerCase();
  if (/systematic review|meta-analysis|systematic-review/.test(normalized)) return "systematic-review";
  if (/journal article|article|review|preprint|book/.test(normalized)) return "published-article";
  return "other";
}

function abstractFromOpenAlex(index: Record<string, number[]> | null | undefined): string {
  if (!index) return "";
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) for (const position of positions) words[position] = word;
  return words.filter(Boolean).join(" ");
}

async function searchPubMed(term: string, limit: number): Promise<{ studies: UnifiedStudy[]; total: number }> {
  const url = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi");
  url.search = new URLSearchParams({ db: "pubmed", term, retmode: "json", retstart: "0", retmax: String(limit), sort: "relevance" }).toString();
  const data = await json(url);
  const ids: string[] = data?.esearchresult?.idlist ?? [];
  const total = Number(data?.esearchresult?.count ?? 0);
  if (!ids.length) return { studies: [], total };
  const fetchUrl = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi");
  fetchUrl.search = new URLSearchParams({ db: "pubmed", retmode: "xml", id: ids.join(",") }).toString();
  const response = await fetch(fetchUrl, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const xml = new DOMParser().parseFromString(await response.text(), "text/xml");
  const txt = (el: Element | null | undefined, selector: string) => el?.querySelector(selector)?.textContent?.trim() ?? "";
  const studies = Array.from(xml.querySelectorAll("PubmedArticle")).map((article) => {
    const art = article.querySelector("Article");
    const id = txt(article, "MedlineCitation > PMID");
    const doi = Array.from(article.querySelectorAll("ArticleId[IdType='doi']")).map((e) => e.textContent?.trim() ?? "").find(Boolean) ?? "";
    const s = emptyStudy(id, txt(art, "ArticleTitle"), "PubMed", `https://pubmed.ncbi.nlm.nih.gov/${id}/`);
    s.doi = doi; s.journal = txt(art, "Journal ISOAbbreviation") || txt(art, "Journal Title");
    s.journalFull = txt(art, "Journal Title");
    const pubDate = art?.querySelector("JournalIssue PubDate");
    s.year = txt(pubDate, "Year") || yearOf(txt(pubDate, "MedlineDate"));
    s.authors = Array.from(art?.querySelectorAll("AuthorList Author") ?? []).map((author) =>
      txt(author, "CollectiveName") || `${txt(author, "LastName")} ${txt(author, "Initials")}`.trim()).filter(Boolean);
    s.abstract = Array.from(art?.querySelectorAll("Abstract AbstractText") ?? []).map((part) => ({
      label: part.getAttribute("Label") ?? "", text: part.textContent?.trim() ?? "",
    }));
    s.pubTypes = Array.from(art?.querySelectorAll("PublicationTypeList PublicationType") ?? []).map((part) => part.textContent ?? "");
    s.recordType = classifyRecordType(s.pubTypes, "PubMed");
    s.abstractAvailability = s.abstract.length ? "available" : "unavailable";
    s.volume = txt(art, "JournalIssue Volume"); s.issue = txt(art, "JournalIssue Issue"); s.pages = txt(art, "Pagination MedlinePgn");
    return s;
  });
  return { studies, total };
}

function removePubMedFieldTags(term: string): string {
  return term.replace(/\[(?:tiab|title|abstract|mesh|majr|pt|dp|au|journal|tw|all)\]/gi, "").replace(/\s+/g, " ").trim();
}
function freeTextQuery(term: string): string {
  return removePubMedFieldTags(term).replace(/[(){}"]/g, " ").replace(/\b(?:AND|OR|NOT)\b/gi, " ").replace(/[+]/g, " ").replace(/\s+/g, " ").trim();
}

async function searchEuropePmc(term: string, limit: number) {
  const url = new URL("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
  url.search = new URLSearchParams({ query: removePubMedFieldTags(term), format: "json", pageSize: String(limit), resultType: "core", synonym: "false" }).toString();
  const data = await json(url);
  const studies = (data?.resultList?.result ?? []).map((item: any) => {
    const id = item.pmid ? `PMID:${item.pmid}` : item.pmcid ? `PMCID:${item.pmcid}` : `EPMC:${item.id}`;
    const s = emptyStudy(id, clean(item.title), "Europe PMC", item.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${item.pmid}/` : item.pmcid ? `https://europepmc.org/articles/${item.pmcid}` : `https://europepmc.org/article/MED/${item.id}`);
    s.doi = clean(item.doi); s.journal = clean(item.journalInfo?.journal?.medlineAbbreviation || item.journalTitle);
    s.journalFull = clean(item.journalInfo?.journal?.title || item.journalTitle);
    s.year = yearOf(item.firstPublicationDate || item.pubYear);
    s.authors = clean(item.authorString).split(/,\s*/).filter(Boolean);
    if (item.abstractText) s.abstract = [{ label: "", text: clean(item.abstractText) }];
    s.pubTypes = (item.pubTypeList?.pubType ?? []).map((v: any) => clean(v));
    s.recordType = classifyRecordType(s.pubTypes, "Europe PMC");
    s.abstractAvailability = s.abstract.length ? "available" : "unavailable";
    s.fullTextLinkAvailable = Boolean(item.isOpenAccess === "Y" || (item.fullTextUrlList?.fullTextUrl ?? []).length);
    return s;
  });
  return { studies, total: Number(data?.hitCount ?? studies.length) };
}

async function searchOpenAlex(term: string, limit: number) {
  const url = new URL("https://api.openalex.org/works");
  url.search = new URLSearchParams({ search: freeTextQuery(term), per_page: String(limit), select: "id,doi,title,publication_year,authorships,primary_location,abstract_inverted_index,type,biblio" }).toString();
  const data = await json(url);
  const studies = (data?.results ?? []).map((item: any) => {
    const id = String(item.id ?? "").split("/").pop() || "unknown";
    const doi = clean(item.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, "");
    const s = emptyStudy(`OPENALEX:${id}`, clean(item.title), "OpenAlex", doi ? `https://doi.org/${doi}` : clean(item.id));
    s.doi = doi; s.year = String(item.publication_year ?? "");
    s.authors = (item.authorships ?? []).map((a: any) => clean(a.author?.display_name)).filter(Boolean);
    s.journal = clean(item.primary_location?.source?.display_name); s.journalFull = s.journal;
    const abstract = abstractFromOpenAlex(item.abstract_inverted_index);
    if (abstract) s.abstract = [{ label: "", text: abstract }];
    s.pubTypes = [clean(item.type)].filter(Boolean);
    s.recordType = classifyRecordType(s.pubTypes, "OpenAlex");
    s.abstractAvailability = s.abstract.length ? "available" : "unavailable";
    s.volume = clean(item.biblio?.volume); s.issue = clean(item.biblio?.issue); s.pages = clean(item.biblio?.first_page) && clean(item.biblio?.last_page) ? `${item.biblio.first_page}-${item.biblio.last_page}` : clean(item.biblio?.first_page);
    return s;
  });
  return { studies, total: Number(data?.meta?.count ?? studies.length) };
}

async function searchCrossref(term: string, limit: number) {
  const url = new URL("https://api.crossref.org/works");
  url.search = new URLSearchParams({ query: freeTextQuery(term), rows: String(limit), select: "DOI,title,author,container-title,published-print,published-online,published,abstract,type,URL,volume,issue,page" }).toString();
  const data = await json(url);
  const studies = (data?.message?.items ?? []).map((item: any) => {
    const doi = clean(item.DOI);
    const s = emptyStudy(`CROSSREF:${doi || clean(item.URL)}`, clean(item.title?.[0]), "Crossref", doi ? `https://doi.org/${doi}` : clean(item.URL));
    s.doi = doi; s.authors = (item.author ?? []).map((a: any) => [a.family, a.given].filter(Boolean).join(" ")).filter(Boolean);
    s.journal = clean(item["container-title"]?.[0]); s.journalFull = s.journal;
    s.year = String(item["published-print"]?.["date-parts"]?.[0]?.[0] ?? item["published-online"]?.["date-parts"]?.[0]?.[0] ?? item.published?.["date-parts"]?.[0]?.[0] ?? "");
    if (item.abstract) s.abstract = [{ label: "", text: clean(item.abstract) }];
    s.pubTypes = [clean(item.type)].filter(Boolean);
    s.recordType = classifyRecordType(s.pubTypes, "Crossref");
    s.abstractAvailability = s.abstract.length ? "available" : "unavailable";
    s.volume = clean(item.volume); s.issue = clean(item.issue); s.pages = clean(item.page);
    return s;
  });
  return { studies, total: Number(data?.message?.["total-results"] ?? studies.length) };
}

async function searchClinicalTrials(term: string, limit: number) {
  const url = new URL("https://clinicaltrials.gov/api/v2/studies");
  url.search = new URLSearchParams({ "query.term": freeTextQuery(term), pageSize: String(limit), countTotal: "true", format: "json" }).toString();
  const data = await json(url);
  const studies = (data?.studies ?? []).map((record: any) => {
    const p = record.protocolSection ?? {};
    const id = clean(p.identificationModule?.nctId);
    const title = clean(p.identificationModule?.briefTitle || p.identificationModule?.officialTitle);
    const s = emptyStudy(`NCT:${id}`, title, "ClinicalTrials.gov", `https://clinicaltrials.gov/study/${id}`);
    s.year = yearOf(p.statusModule?.studyFirstPostDateStruct?.date || p.statusModule?.studyFirstSubmitDate);
    s.journal = "Clinical trial registry"; s.journalFull = "ClinicalTrials.gov";
    const status = clean(p.statusModule?.overallStatus);
    const conditions = (p.conditionsModule?.conditions ?? []).map(clean).filter(Boolean);
    const summary = clean(p.descriptionModule?.briefSummary);
    s.abstract = summary ? [{ label: "Study summary", text: summary }] : [];
    s.contentLabel = "Registry summary";
    s.pubTypes = ["Clinical trial", status, ...conditions].filter(Boolean);
    s.recordType = "clinical-trial-registry";
    // A registry's brief summary is not a journal abstract.
    s.abstractAvailability = "unavailable";
    return s;
  });
  return { studies, total: Number(data?.totalCount ?? studies.length) };
}

const providers: { source: LiteratureSource; run: (term: string, limit: number) => Promise<{ studies: UnifiedStudy[]; total: number }>; queryNote?: string }[] = [
  { source: "PubMed", run: searchPubMed },
  { source: "Europe PMC", run: searchEuropePmc, queryNote: "PubMed field tags are removed. Boolean operators are retained, but PubMed field-specific semantics may differ from Europe PMC syntax." },
  { source: "OpenAlex", run: searchOpenAlex, queryNote: "PubMed field tags and AND/OR/NOT operators are removed; this becomes a broader free-text discovery search, so exclusions and field restrictions may not apply." },
  { source: "Crossref", run: searchCrossref, queryNote: "PubMed field tags and AND/OR/NOT operators are removed; this becomes broad metadata discovery, so exclusions and field restrictions may not apply." },
  { source: "ClinicalTrials.gov", run: searchClinicalTrials, queryNote: "PubMed field tags and AND/OR/NOT operators are removed; this becomes broad trial-registry search, not a published-article search." },
];

export function deduplicateStudies(studies: UnifiedStudy[]): UnifiedStudy[] {
  const fields: StudyField[] = ["title", "authors", "journal", "journalFull", "year", "doi", "abstract", "pubTypes", "volume", "issue", "pages", "url", "fullTextLinkAvailable"];
  const hasValue = (study: UnifiedStudy, field: StudyField): boolean => {
    const value = study[field];
    return Array.isArray(value) ? value.length > 0 : typeof value === "string" ? value.trim().length > 0 : typeof value === "boolean" ? value !== undefined : false;
  };
  studies.forEach((study) => {
    study.fieldSources = { ...(study.fieldSources ?? {}) };
    for (const field of fields) {
      if (hasValue(study, field) && !study.fieldSources[field]) study.fieldSources[field] = study.source;
    }
  });
  const parent = studies.map((_, index) => index);
  const identities = studies.map((study) => {
    const doi = normalizeDoi(study.doi);
    const pmid = study.pmid.match(/^(?:PMID:)?(\d+)$/)?.[1];
    const pmcid = study.pmid.match(/^(?:PMCID:)?(PMC\d+)$/i)?.[1]?.toUpperCase();
    return {
      doi: new Set(doi ? [doi] : []),
      pmid: new Set(pmid ? [pmid] : []),
      pmcid: new Set(pmcid ? [pmcid] : []),
    };
  });
  const find = (index: number): number => {
    if (parent[index] !== index) parent[index] = find(parent[index]);
    return parent[index];
  };
  const union = (left: number, right: number): boolean => {
    const a = find(left), b = find(right);
    if (a === b) return true;
    const conflicts = (key: "doi" | "pmid" | "pmcid") =>
      identities[a][key].size > 0 && identities[b][key].size > 0 &&
      ![...identities[a][key]].some((value) => identities[b][key].has(value));
    // Never merge records when any populated strong identifier contradicts another.
    if (conflicts("doi") || conflicts("pmid") || conflicts("pmcid")) return false;
    parent[b] = a;
    for (const key of ["doi", "pmid", "pmcid"] as const) {
      for (const value of identities[b][key]) identities[a][key].add(value);
    }
    return true;
  };
  const owners = new Map<string, number>();
  const identifiers = studies.map((study, index) => {
    const identity = identities[index];
    const strong = [
      ...[...identity.doi].map((value) => "doi:" + value),
      ...[...identity.pmid].map((value) => "pmid:" + value),
      ...[...identity.pmcid].map((value) => "pmcid:" + value),
    ];
    if (strong.length) return strong;
    const title = normalizedTitle(study.title);
    // Short/generic titles (e.g. "Editorial", "Correction") are unsafe deduplication keys.
    const firstAuthor = normalizedTitle(study.authors[0] ?? "");
    // Title-only matching can collapse distinct studies; require year and first author too.
    return title.length >= 36 && title.split(" ").length >= 6 && study.year && firstAuthor
      ? ["title-author-year:" + title + "|" + firstAuthor + "|" + study.year]
      : ["source-record:" + study.source + ":" + study.sourceId];
  });
  identifiers.forEach((keys, index) => keys.forEach((key) => {
    const previous = owners.get(key);
    if (previous === undefined) owners.set(key, index);
    else union(index, previous);
  }));
  const merged = new Map<number, UnifiedStudy>();
  studies.forEach((study, index) => {
    // Preserve source records with missing titles; they are not safe to deduplicate.
    if (!study.title || study.title === "Untitled record") {
      merged.set(index, { ...study, sourcesFoundIn: [...new Set(study.sourcesFoundIn ?? [study.source])] });
      return;
    }
    const root = find(index);
    const existing = merged.get(root);
    if (!existing) {
      merged.set(root, { ...study, sourcesFoundIn: [...new Set(study.sourcesFoundIn ?? [study.source])] });
      return;
    }
    existing.sourcesFoundIn = [...new Set([...(existing.sourcesFoundIn ?? [existing.source]), ...(study.sourcesFoundIn ?? [study.source])])];
    const fill = (field: StudyField, isMissing: boolean) => {
      if (isMissing && hasValue(study, field)) {
        (existing as any)[field] = (study as any)[field];
        existing.fieldSources = { ...(existing.fieldSources ?? {}), [field]: study.fieldSources?.[field] ?? study.source };
      }
    };
    fill("doi", !existing.doi);
    fill("abstract", !existing.abstract.length);
    fill("authors", !existing.authors.length);
    fill("year", !existing.year);
    fill("journal", !existing.journal);
    fill("journalFull", !existing.journalFull);
    fill("fullTextLinkAvailable", existing.fullTextLinkAvailable === undefined);
    fill("volume", !existing.volume);
    fill("issue", !existing.issue);
    fill("pages", !existing.pages);
    fill("pubTypes", !existing.pubTypes.length);
    fill("url", !existing.url);
  });
  return [...merged.values()];
}
export async function searchAllSources(term: string, limit = 10): Promise<UnifiedSearchResult> {
  const settled = await Promise.allSettled(providers.map(async (provider) => ({
    source: provider.source, ...(await provider.run(term, limit)),
  })));
  const sources: SourceStatus[] = settled.map((result, index) => result.status === "fulfilled"
    ? { source: result.value.source, status: "ok", total: result.value.total, queryNote: providers[index].queryNote }
    : { source: providers[index].source, status: "error", total: 0, error: result.reason instanceof Error ? result.reason.message : "Source unavailable", queryNote: providers[index].queryNote });
  const successful = settled.filter((result): result is PromiseFulfilledResult<{ source: LiteratureSource; studies: UnifiedStudy[]; total: number }> => result.status === "fulfilled");
  if (!successful.length) throw new Error("All literature sources are currently unavailable. No results have been fabricated.");
  const studies = deduplicateStudies(successful.flatMap((result) => result.value.studies));
  return { total: studies.length, studies, sources };
}
