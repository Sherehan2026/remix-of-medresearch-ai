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
