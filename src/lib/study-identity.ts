import type { Study } from "./pubmed";

/** Stable identity without inventing identifiers: PMID, then DOI, then source-native ID. */
export function studyIdentity(study: Study): string {
  if (study.pmid) return `pmid:${study.pmid}`;
  if (study.doi) return `doi:${study.doi.trim().toLowerCase().replace(/^https?:\\/\\/(?:dx\\.)?doi\\.org\\//i, "")}`;
  return `${study.source ?? "unknown"}:${study.sourceId ?? ""}`;
}

function aliases(study: Study): string[] {
  const values = [
    study.pmid ? `pmid:${study.pmid.trim()}` : "",
    study.doi ? `doi:${study.doi.trim().toLowerCase().replace(/^https?:\\/\\/(?:dx\\.)?doi\\.org\\//i, "")}` : "",
    study.sourceId ? `${study.source ?? "unknown"}:${study.sourceId}` : "",
  ];
  return [...new Set(values.filter(Boolean))];
}

/** Merge duplicate records using any shared verified identifier and preserve database attribution. */
export function mergeStudies(records: Study[]): Study[] {
  const merged = new Map<string, Study>();
  const aliasToKey = new Map<string, string>();
  for (const record of records) {
    const matches = [...new Set(aliases(record).map((alias) => aliasToKey.get(alias)).filter((key): key is string => Boolean(key)))];
    const key = matches[0] ?? studyIdentity(record);
    let previous = merged.get(key);
    for (const duplicateKey of matches.slice(1)) {
      const duplicate = merged.get(duplicateKey);
      if (!duplicate || !previous) continue;
      const preferred = previous.source === "PubMed" ? previous : duplicate.source === "PubMed" ? duplicate : previous;
      const other = preferred === previous ? duplicate : previous;
      previous = combine(preferred, other);
      merged.delete(duplicateKey);
    }
    if (!previous) {
      merged.set(key, { ...record, sourceDatabases: [...new Set(record.sourceDatabases ?? [record.source ?? "unknown"])] });
    } else {
      const preferred = previous.source === "PubMed" ? previous : record.source === "PubMed" ? record : previous;
      const other = preferred === previous ? record : previous;
      merged.set(key, combine(preferred, other));
    }
    const current = merged.get(key)!;
    for (const alias of [...aliases(record), ...aliases(current)]) aliasToKey.set(alias, key);
  }
  return [...merged.values()];
}

function combine(preferred: Study, other: Study): Study {
  return {
    ...other,
    ...preferred,
    pmid: preferred.pmid || other.pmid || "",
    pmcid: preferred.pmcid || other.pmcid || "",
    doi: preferred.doi || other.doi || "",
    abstract: preferred.abstract.length ? preferred.abstract : other.abstract,
    authors: preferred.authors.length ? preferred.authors : other.authors,
    sourceDatabases: [...new Set([...(preferred.sourceDatabases ?? [preferred.source ?? "unknown"]), ...(other.sourceDatabases ?? [other.source ?? "unknown"])])],
  };
}
