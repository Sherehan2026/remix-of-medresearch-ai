import { interleaveStudiesBySource, mergeStudiesByIdentity, type Study } from "./pubmed";

export const MAX_UNIFIED_SEARCH_WINDOW = 100;

export type UnifiedStudyPage = {
  studies: Study[];
  /** Unique records available inside the supplied bounded candidate window, not a global database hit count. */
  uniqueCount: number;
  page: number;
  pageSize: number;
  hasNextPage: boolean;
  /** True when deduplication produced more records than the configured window can expose. */
  windowTruncated: boolean;
};

/**
 * Paginates a single, already-collected prefix window from every available provider.
 *
 * Callers must fetch each provider from its first result through the same bounded
 * candidate window before calling this function. Passing independently offset
 * provider pages does not provide cross-page deduplication and is intentionally
 * not treated as a globally consistent result set.
 */
export function paginateUnifiedStudyWindow(
  sourceWindows: readonly (readonly Study[])[],
  page: number,
  pageSize: number,
  windowLimit = MAX_UNIFIED_SEARCH_WINDOW,
  sourceWindowMayHaveMore = false,
): UnifiedStudyPage {
  if (!Number.isInteger(page) || page < 1) {
    throw new RangeError("Page must be a positive integer.");
  }
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw new RangeError("Page size must be a positive integer.");
  }
  if (!Number.isInteger(windowLimit) || windowLimit < 1) {
    throw new RangeError("Window limit must be a positive integer.");
  }

  // Enforce a hard per-provider candidate cap here as well as at the fetch
  // boundary, so a caller cannot accidentally pass an unbounded provider list.
  const cappedWindows = sourceWindows.map((window) => window.slice(0, windowLimit));
  const providerWindowExceeded = sourceWindows.some((window) => window.length > windowLimit);
  const merged = mergeStudiesByIdentity(cappedWindows.flatMap((window) => [...window]));
  const ordered = interleaveStudiesBySource(merged, merged.length);
  // A provider can have more records even when its fetched prefix is exactly
  // the limit, so callers must pass this signal from provider totals/page sizes.
  const windowTruncated = providerWindowExceeded || ordered.length > windowLimit || sourceWindowMayHaveMore;
  const available = ordered.slice(0, windowLimit);
  const start = (page - 1) * pageSize;
  const end = start + pageSize;

  return {
    studies: available.slice(start, end),
    uniqueCount: available.length,
    page,
    pageSize,
    hasNextPage: end < available.length,
    windowTruncated,
  };
}
