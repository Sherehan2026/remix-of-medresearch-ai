import { describe, expect, it } from "vitest";
import { areAllSearchProvidersUnavailable } from "@/lib/search-status";

describe("search provider availability", () => {
  it("identifies a complete provider outage", () => {
    expect(areAllSearchProvidersUnavailable({
      pubmed: "error", europePmc: "error", openAlex: "error", crossrefSearch: "error",
    })).toBe(true);
  });

  it("does not call a partial outage a complete outage", () => {
    expect(areAllSearchProvidersUnavailable({
      pubmed: "ok", europePmc: "error", openAlex: "error", crossrefSearch: "error",
    })).toBe(false);
  });
});
