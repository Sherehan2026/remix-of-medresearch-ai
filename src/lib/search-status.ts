export type CrossrefEnrichmentStatus = "ok" | "partial" | "unavailable" | "not-needed";

export function getCrossrefEnrichmentStatus(success: number, attempted: number, totalCandidates = attempted): CrossrefEnrichmentStatus {
  if (attempted <= 0) return "not-needed";
  if (success <= 0) return "unavailable";
  if (success < attempted || attempted < totalCandidates) return "partial";
  return "ok";
}

export type SearchProviderStatus = {
  pubmed: "ok" | "partial" | "error";
  europePmc: "ok" | "partial" | "error";
  openAlex: "ok" | "partial" | "error";
  crossrefSearch: "ok" | "partial" | "error";
};

export function areAllSearchProvidersUnavailable(status: SearchProviderStatus): boolean {
  return status.pubmed === "error"
    && status.europePmc === "error"
    && status.openAlex === "error"
    && status.crossrefSearch === "error";
}

/** True when at least one search provider returned an incomplete response. */
export function hasPartialSearchProvider(status: SearchProviderStatus): boolean {
  return status.pubmed === "partial"
    || status.europePmc === "partial"
    || status.openAlex === "partial"
    || status.crossrefSearch === "partial";
}

export function getSearchProviderStatusLabel(status: SearchProviderStatus[keyof SearchProviderStatus], total: number): string {
  if (status === "error") return "Unavailable";
  if (status === "partial") return `Partial · ${total.toLocaleString()} results`;
  return `Connected · ${total.toLocaleString()} results`;
}

/** Classifies a successful provider response as partial when fewer valid records than expected were returned. */
export function getProviderResponseStatus(
  available: boolean,
  fetchedRecords: number,
  acceptedRecords: number,
  reportedTotal: number,
  providerLimit: number,
): SearchProviderStatus[keyof SearchProviderStatus] {
  if (!available) return "error";
  const expectedInWindow = Math.min(Math.max(0, reportedTotal), Math.max(0, providerLimit));
  // A short raw response indicates retrieval incompleteness; rejected raw records
  // indicate validation/parsing loss. Deduplication happens later and is not counted here.
  return fetchedRecords < expectedInWindow || acceptedRecords < fetchedRecords ? "partial" : "ok";
}

/** True only when the provider reports raw records beyond the fetched response window. */
export function providerHasMoreResults(reportedTotal: number, fetchedRecords: number): boolean {
  return reportedTotal > fetchedRecords;
}
