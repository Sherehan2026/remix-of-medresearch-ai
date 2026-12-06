import { describe, expect, it } from "vitest";
import { forestStudyLabel } from "@/components/ForestPlot";

describe("Forest plot source identifiers", () => {
  it("labels numeric PubMed identifiers as PMIDs", () => {
    expect(forestStudyLabel("123456")).toBe("PMID 123456");
  });

  it("does not mislabel DOI, PMCID or other stable identifiers as PMIDs", () => {
    expect(forestStudyLabel("DOI:10.1000/example")).toBe("DOI:10.1000/example");
    expect(forestStudyLabel("PMCID:PMC123456")).toBe("PMCID:PMC123456");
    expect(forestStudyLabel("OPENALEX:W123")).toBe("OPENALEX:W123");
  });
});
