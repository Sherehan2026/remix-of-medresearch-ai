import type { Study } from "./pubmed";

/** Stable identity without inventing identifiers: PMID, then DOI, then source-native ID. */
export function studyIdentity(study: Study): string {
  if (study.pmid) return `pmid:${study.pmid}`;
  if (study.doi) return `doi:${study.doi.toLowerCase()}`;
  return `${study.source ?? "unknown"}:${study.sourceId ?? ""}`;
}

/** Merge duplicate records while preserving every database attribution. PubMed metadata wins conflicts. */
export function mergeStudies(records: Study[]): Study[] {
  const merged = new Map<string, Study>();
  for (const record of records) {
    const key = studyIdentity(record);
    const previous = merged.get(key);
    if (!previous) {
      merged.set(key, { ...record, sourceDatabases: [...new Set(record.sourceDatabases ?? [record.source ?? "unknown"])] });
      continue;
    }
    const preferred = previous.source === "PubMed" ? previous : record.source === "PubMed" ? record : previous;
    const other = preferred === previous ? record : previous;
    merged.set(key, {
      ...other,
      ...preferred,
      pmid: preferred.pmid || other.pmid || "",
      pmcid: preferred.pmcid || other.pmcid || "",
      doi: preferred.doi || other.doi || "",
      abstract: preferred.abstract.length ? preferred.abstract : other.abstract,
      authors: preferred.authors.length ? preferred.authors : other.authors,
      sourceDatabases: [...new Set([...(previous.sourceDatabases ?? [previous.source ?? "unknown"]), ...(record.sourceDatabases ?? [record.source ?? "unknown"])])],
    });
  }
  return [...merged.values()];
}
