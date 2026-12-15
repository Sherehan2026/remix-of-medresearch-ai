import { describe, expect, it } from "vitest";
import { hasOnlyPubMedEvidenceIdentifiers, isCurrentEvidenceRequest } from "@/components/EvidenceAnalysis";

describe("evidence analysis request identity", () => {
  it("accepts a response only for the still-selected study signature", () => {
    expect(isCurrentEvidenceRequest("studies-A", "studies-A", false)).toBe(true);
  });

  it("rejects a late response after the selected studies change", () => {
    expect(isCurrentEvidenceRequest("studies-A", "studies-B", false)).toBe(false);
  });

  it("rejects an aborted response even when the selection is unchanged", () => {
    expect(isCurrentEvidenceRequest("studies-A", "studies-A", true)).toBe(false);
  });
});

describe("evidence analysis source eligibility notice", () => {
  it("allows only selected records with numeric PubMed identifiers", () => {
    expect(hasOnlyPubMedEvidenceIdentifiers([])).toBe(false);
    expect(hasOnlyPubMedEvidenceIdentifiers([{ pmid: "123", sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123" }] }])).toBe(false);
    expect(hasOnlyPubMedEvidenceIdentifiers([
      { pmid: "123", sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123" }] },
      { pmid: "456", sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "456" }] },
    ])).toBe(true);
    expect(hasOnlyPubMedEvidenceIdentifiers([{ pmid: "123" }, { pmid: "DOI:10.1000/example" }])).toBe(false);
    expect(hasOnlyPubMedEvidenceIdentifiers([{ pmid: "PMCID:PMC1234567" }])).toBe(false);
    expect(hasOnlyPubMedEvidenceIdentifiers([{ pmid: "123", identityStatus: "unresolved" }, { pmid: "456" }])).toBe(false);
  });
});
