import { describe, expect, it } from "vitest";
import { evidenceSelectionSignature, hasOnlyPubMedEvidenceIdentifiers, isCurrentEvidenceRequest } from "@/components/EvidenceAnalysis";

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

describe("evidence analysis selection signature", () => {
  const baseStudy = {
    pmid: "123", title: "Study", authors: [], journal: "", journalFull: "", year: "2026",
    volume: "", issue: "", pages: "", doi: "", abstract: [{ label: "", text: "Abstract text." }],
    pubTypes: [],
    sourceReferences: [{ provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123" }],
  };

  it("changes when editorial verification status changes", () => {
    const unchecked = evidenceSelectionSignature([baseStudy]);
    const checked = evidenceSelectionSignature([{ ...baseStudy, editorialStatusChecked: true }]);
    expect(checked).not.toBe(unchecked);
  });

  it("changes when a retraction or correction flag is added", () => {
    const clean = evidenceSelectionSignature([{ ...baseStudy, editorialStatusChecked: true }]);
    const flagged = evidenceSelectionSignature([{ ...baseStudy, editorialStatusChecked: true, editorialFlags: ["retracted"] }]);
    expect(flagged).not.toBe(clean);
  });

  it("changes when editorial relations or metadata conflicts change", () => {
    const clean = evidenceSelectionSignature([{ ...baseStudy, editorialStatusChecked: true }]);
    const related = evidenceSelectionSignature([{ ...baseStudy, editorialStatusChecked: true, editorialRelations: [{ type: "RetractionIn" as const, relatedPmid: "456" }] }]);
    const conflicted = evidenceSelectionSignature([{ ...baseStudy, editorialStatusChecked: true, metadataConflicts: ["title" as const] }]);
    expect(related).not.toBe(clean);
    expect(conflicted).not.toBe(clean);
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
