import type { Study } from "./pubmed";

function normalizeDoi(doi: string): string {
  const value = doi.trim().toLowerCase();
  if (value.startsWith("https://dx.doi.org/")) return value.slice("https://dx.doi.org/".length);
  if (value.startsWith("http://dx.doi.org/")) return value.slice("http://dx.doi.org/".length);
  if (value.startsWith("https://doi.org/")) return value.slice("https://doi.org/".length);
  if (value.startsWith("http://doi.org/")) return value.slice("http://doi.org/".length);
  return value;
}

/** Stable identity without inventing identifiers: PMID, then DOI, then source-native ID. */
export function studyIdentity(study: Study): string {
  if (study.pmid) return `pmid:${study.pmid.trim()}`;
  if (study.doi) return `doi:${normalizeDoi(study.doi)}`;
  return `${study.source ?? "unknown"}:${study.sourceId ?? ""}`;
}

function aliases(study: Study): string[] {
  const nativeIds = [
    ...(study.sourceIdentifiers ?? []),
    ...(study.sourceId ? [{ source: study.source ?? "unknown", id: study.sourceId }] : []),
  ];
  return [...new Set([
    study.pmid ? `pmid:${study.pmid.trim()}` : "",
    study.doi ? `doi:${normalizeDoi(study.doi)}` : "",
    ...nativeIds.map(({ source, id }) => id ? `${source}:${id}` : ""),
  ].filter(Boolean))];
}

/** Merge records transitively when they share any verified PMID, DOI, or source-native identifier. */
export function mergeStudies(records: Study[]): Study[] {
  const parent = records.map((_, index) => index);
  const find = (index: number): number => {
    if (parent[index] !== index) parent[index] = find(parent[index]);
    return parent[index];
  };
  const union = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent[b] = a;
  };
  const ownerByAlias = new Map<string, number>();
  records.forEach((record, index) => {
    for (const alias of aliases(record)) {
      const owner = ownerByAlias.get(alias);
      if (owner !== undefined) union(index, owner);
      else ownerByAlias.set(alias, index);
    }
  });

  const groups = new Map<number, Study>();
  records.forEach((record, index) => {
    const root = find(index);
    const previous = groups.get(root);
    if (!previous) {
      groups.set(root, { ...record, sourceDatabases: [...new Set(record.sourceDatabases ?? [record.source ?? "unknown"])] });
      return;
    }
    const preferred = previous.source === "PubMed" ? previous : record.source === "PubMed" ? record : previous;
    const other = preferred === previous ? record : previous;
    groups.set(root, combine(preferred, other));
  });
  return [...groups.values()];
}

function identifiers(study: Study): { source: string; id: string }[] {
  if (study.sourceIdentifiers?.length) return study.sourceIdentifiers;
  return study.sourceId ? [{ source: study.source ?? "unknown", id: study.sourceId }] : [];
}

function combine(preferred: Study, other: Study): Study {
  const sourceIdentifiers = [...identifiers(preferred), ...identifiers(other)];
  const uniqueIdentifiers = [...new Map(sourceIdentifiers.map((item) => [`${item.source}:${item.id}`, item])).values()];
  return {
    ...other,
    ...preferred,
    pmid: preferred.pmid || other.pmid || "",
    pmcid: preferred.pmcid || other.pmcid || "",
    doi: preferred.doi || other.doi || "",
    abstract: preferred.abstract.length ? preferred.abstract : other.abstract,
    authors: preferred.authors.length ? preferred.authors : other.authors,
    sourceDatabases: [...new Set([...(preferred.sourceDatabases ?? [preferred.source ?? "unknown"]), ...(other.sourceDatabases ?? [other.source ?? "unknown"])])],
    sourceIdentifiers: uniqueIdentifiers,
  };
}
