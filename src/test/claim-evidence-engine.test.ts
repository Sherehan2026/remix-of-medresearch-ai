import { describe, expect, it } from "vitest";
import {
  decomposeClaim,
  detectEvidenceContradictions,
  verifyClaimAgainstEvidence,
  type ClaimEvidenceExcerpt,
} from "@/lib/claim-evidence-engine";

const source = (pmid: string, text: string, evidenceLevel: "abstract" | "full_text" = "abstract"): ClaimEvidenceExcerpt => ({
  pmid, text, evidenceLevel,
});

describe("independent claim-to-evidence engine", () => {
  it("decomposes compound claims into independently checked sentences", () => {
    expect(decomposeClaim("A was observed. B was not observed.")).toEqual(["A was observed.", "B was not observed."]);
  });
  it("supports a complete verbatim claim", () => {
    const result = verifyClaimAgainstEvidence("Exposure X was associated with outcome Y.", [source("1", "Exposure X was associated with outcome Y.")]);
    expect(result.status).toBe("SUPPORTED");
    expect(result.supportingExcerpts.map((item) => item.pmid)).toEqual(["1"]);
  });
  it("marks a partly supported compound claim as PARTIALLY_SUPPORTED", () => {
    const result = verifyClaimAgainstEvidence("Exposure X was associated with outcome Y. Exposure X prevented outcome Y.", [source("1", "Exposure X was associated with outcome Y.")]);
    expect(result.status).toBe("PARTIALLY_SUPPORTED");
    expect(result.atomicClaims[1]?.status).toBe("UNSUPPORTED");
  });
  it("rejects an unsupported paraphrase despite a relevant-looking quotation", () => {
    expect(verifyClaimAgainstEvidence("The treatment cured the disease.", [source("1", "Exposure X was associated with outcome Y.")]).status).toBe("UNSUPPORTED");
  });
  it("detects opposite-polarity statements without dropping either study", () => {
    const excerpts = [source("1", "Exposure X was associated with outcome Y."), source("2", "Exposure X was not associated with outcome Y.")];
    const conflicts = detectEvidenceContradictions(excerpts);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.sources.map((item) => item.pmid).sort()).toEqual(["1", "2"]);
  });
  it("does not upgrade association-only evidence into causation", () => {
    const result = verifyClaimAgainstEvidence("Exposure X caused outcome Y.", [source("1", "Exposure X was associated with outcome Y.")]);
    expect(result.status).toBe("UNSUPPORTED");
    expect(result.atomicClaims[0]?.reason).toMatch(/Causal wording/);
  });
  it("does not equate statistical significance with clinical importance", () => {
    expect(verifyClaimAgainstEvidence("The result was clinically important.", [source("1", "The result was statistically significant.")]).status).toBe("UNSUPPORTED");
  });
  it("requires full text when the requested verification level is full_text", () => {
    const result = verifyClaimAgainstEvidence("The full-text table confirms the subgroup effect.", [source("1", "The abstract reports an overall association.")], { requiredEvidenceLevel: "full_text" });
    expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
  });
  it("requires every source for a multi-study agreement", () => {
    const result = verifyClaimAgainstEvidence("Exposure X was associated with outcome Y.", [source("1", "Exposure X was associated with outcome Y."), source("2", "Exposure X was not associated with outcome Y.")], { requireAllSources: true });
    expect(result.status).toBe("PARTIALLY_SUPPORTED");
  });
  it("returns INSUFFICIENT_EVIDENCE when no source text exists", () => {
    expect(verifyClaimAgainstEvidence("Exposure X caused outcome Y.", [source("1", "  ")]).status).toBe("INSUFFICIENT_EVIDENCE");
  });
});
