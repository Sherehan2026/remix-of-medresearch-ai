export type CrossrefEnrichmentStatus = "ok" | "partial" | "unavailable" | "not-needed";

export function getCrossrefEnrichmentStatus(success: number, attempted: number, totalCandidates = attempted): CrossrefEnrichmentStatus {
  if (attempted <= 0) return "not-needed";
  if (success <= 0) return "unavailable";
  if (success < attempted || attempted < totalCandidates) return "partial";
  return "ok";
}

export type SearchProviderStatus = {
  pubmed: "ok" | "error";
  europePmc: "ok" | "error";
  openAlex: "ok" | "error";
  crossrefSearch: "ok" | "error";
};

export function areAllSearchProvidersUnavailable(status: SearchProviderStatus): boolean {
  return status.pubmed === "error"
    && status.europePmc === "error"
    && status.openAlex === "error"
    && status.crossrefSearch === "error";
}
