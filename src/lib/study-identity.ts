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
  const nativeIdentifier = study.sourceIdentifiers?.find(({ id }) => id?.trim())
    ?? (study.sourceId?.trim() ? { source: study.source ?? "unknown", id: study.sourceId.trim() } : undefined);
  return nativeIdentifier ? `${nativeIdentifier.source}:${nativeIdentifier.id.trim()}` : "";
}

function aliases(study: Study): string[] {
  const nativeIds = [
    ...(study.sourceIdentifiers ?? []),
    ...(study.sourceId ? [{ source: study.source ?? "unknown", id: study.sourceId }] : []),
  ];
  return [...new Set([
    study.pmid ? `pmid:${study.pmid.trim()}` : "",
    study.doi ? `doi:${normalizeDoi(study.doi)}` : "",
    ...nativeIds.map(({ source, id }) => id?.trim() ? `${source}:${id.trim()}` : ""),
  ].filter(Boolean))];
}

/** Merge records transitively when they share a verified PMID, DOI, or source-native identifier. */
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
  // Build alias groups first. If one DOI or source-native identifier is attached
  // to multiple distinct PMIDs, treat that alias as ambiguous and never use it to merge.
  const indicesByAlias = new Map<string, number[]>();
  records.forEach((record, index) => {
    for (const alias of aliases(record)) {
      const indices = indicesByAlias.get(alias) ?? [];
      indices.push(index);
      indicesByAlias.set(alias, indices);
    }
  });

  const pmidsByRoot = records.map((record) => new Set(record.pmid?.trim() ? [record.pmid.trim()] : []));
  const unionSafely = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a === b) return;
    const aPmids = pmidsByRoot[a];
    const bPmids = pmidsByRoot[b];
    // Never collapse two records/groups that assert different PubMed identities.
    if ([...aPmids].some((pmid) => [...bPmids].some((other) => other !== pmid))) return;
    parent[b] = a;
    for (const pmid of bPmids) aPmids.add(pmid);
  };

  for (const [alias, indices] of indicesByAlias) {
    const distinctPmids = new Set(indices.map((index) => records[index].pmid?.trim()).filter((pmid): pmid is string => Boolean(pmid)));
    if (distinctPmids.size > 1) continue;
    for (let i = 1; i < indices.length; i += 1) unionSafely(indices[0], indices[i]);
  }

  const groups = new Map<number, Study>();
  records.forEach((record, index) => {
    const root = find(index);
    const previous = groups.get(root);
    if (!previous) {
      groups.set(root, {
        ...record,
        sourceDatabases: [...new Set(record.sourceDatabases ?? [record.source ?? "unknown"])],
        fieldSources: { ...(record.fieldSources ?? {}) },
      });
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

function hasValue(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0 && value !== "(No title)";
  if (Array.isArray(value)) return value.length > 0;
  return value !== null && value !== undefined;
}

function combine(preferred: Study, other: Study): Study {
  const sourceIdentifiers = [...identifiers(preferred), ...identifiers(other)];
  const uniqueIdentifiers = [...new Map(sourceIdentifiers.map((item) => [`${item.source}:${item.id}`, item])).values()];
  const fields = [
    "title", "authors", "journal", "journalFull", "year", "publicationDate",
    "volume", "issue", "pages", "doi", "abstract", "pubTypes", "pmcid", "fullTextUrl",
  ] as const;
  const fieldSources = { ...(other.fieldSources ?? {}), ...(preferred.fieldSources ?? {}) };
  for (const field of fields) {
    if (!hasValue(preferred[field]) && hasValue(other[field])) {
      (fieldSources as Record<string, string>)[field] =
        other.fieldSources?.[field] ?? other.source ?? "unknown";
    }
  }
  return {
    ...other,
    ...preferred,
    pmid: preferred.pmid || other.pmid || "",
    pmcid: hasValue(preferred.pmcid) ? preferred.pmcid : other.pmcid || "",
    doi: hasValue(preferred.doi) ? preferred.doi : other.doi || "",
    title: hasValue(preferred.title) ? preferred.title : other.title,
    authors: hasValue(preferred.authors) ? preferred.authors : other.authors,
    journal: hasValue(preferred.journal) ? preferred.journal : other.journal,
    journalFull: hasValue(preferred.journalFull) ? preferred.journalFull : other.journalFull,
    year: hasValue(preferred.year) ? preferred.year : other.year,
    publicationDate: hasValue(preferred.publicationDate) ? preferred.publicationDate : other.publicationDate,
    volume: hasValue(preferred.volume) ? preferred.volume : other.volume,
    issue: hasValue(preferred.issue) ? preferred.issue : other.issue,
    pages: hasValue(preferred.pages) ? preferred.pages : other.pages,
    abstract: hasValue(preferred.abstract) ? preferred.abstract : other.abstract,
    pubTypes: hasValue(preferred.pubTypes) ? preferred.pubTypes : other.pubTypes,
    url: hasValue(preferred.url) ? preferred.url : other.url,
    fullTextUrl: hasValue(preferred.fullTextUrl) ? preferred.fullTextUrl : other.fullTextUrl,
    sourceDatabases: [...new Set([...(preferred.sourceDatabases ?? [preferred.source ?? "unknown"]), ...(other.sourceDatabases ?? [other.source ?? "unknown"])])],
    sourceIdentifiers: uniqueIdentifiers,
    fieldSources,
  };
}
