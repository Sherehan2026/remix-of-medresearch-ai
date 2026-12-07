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

export function getSearchProviderStatusLabel(status: SearchProviderStatus[keyof SearchProviderStatus], total: number): string {
  if (status === "error") return "Unavailable";
  if (status === "partial") return `Partial · ${total.toLocaleString()} results`;
  return `Connected · ${total.toLocaleString()} results`;
}
