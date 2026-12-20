import { describe, expect, it } from "vitest";
import {
  decomposeClaim,
  decomposeAtomicClaims,
  detectEvidenceContradictions,
  verifyClaimAgainstEvidence,
  verifyClaimNumericalIntegrity,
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
    expect(result.status).toBe("CONTRADICTED");
    expect(result.atomicClaims[0]?.contradictingSources).toContain("2");
  });
  it("extracts explicit PICO, design, sample size and follow-up without inventing missing fields", () => {
    const result = decomposeAtomicClaims(
      "Among adult patients receiving Drug A compared with placebo, a randomized controlled trial enrolled 240 participants and followed them for 12 months. The primary outcome was mortality.",
    );
    expect(result[0]?.population).toMatch(/adult patients/i);
    expect(result[0]?.interventionOrExposure).toMatch(/Drug A/i);
    expect(result[0]?.comparator).toMatch(/placebo/i);
    expect(result[0]?.studyDesign).toMatch(/randomized controlled trial/i);
    expect(result[0]?.sampleSize).toBe("240");
    expect(result[0]?.followUpDuration).toBe("12 months");
    expect(result[1]?.outcome).toBe("primary outcome");
    expect(result[1]?.outcomeClassification).toBe("primary");
    expect(result[1]?.outcomeName).toBe("mortality");
    expect(result[1]?.sampleSize).toBeNull();

    const secondary = decomposeAtomicClaims("The secondary endpoint was recurrence.")[0];
    expect(secondary?.outcomeClassification).toBe("secondary");
    expect(secondary?.outcomeName).toBe("recurrence");
    const unclassified = decomposeAtomicClaims("Mortality was lower in the intervention group.")[0];
    expect(unclassified?.outcomeClassification).toBeNull();
    expect(unclassified?.outcomeName).toBe("mortality");
  });

  it("flags coordinated clauses as compound or ambiguous instead of silently splitting them", () => {
    const result = decomposeAtomicClaims("Treatment A increased survival and reduced recurrence.");
    expect(result[0]?.atomicity).toBe("compound_or_ambiguous");
  });

  it("extracts explicit effect size, confidence interval and p-value", () => {
    const result = decomposeAtomicClaims("The hazard ratio was 0.72 (95% CI 0.60 to 0.86; p=0.003).");
    expect(result[0]?.effectSize).toMatch(/hazard ratio was 0.72/i);
    expect(result[0]?.confidenceInterval).toMatch(/95% CI 0.60 to 0.86/i);
    expect(result[0]?.pValue).toMatch(/p=0.003/i);
  });

  it("preserves RR, OR and HR as distinct reported effect measures", () => {
    const cases = [
      ["The risk ratio was 0.72.", /risk ratio was 0.72/i],
      ["The odds ratio was 1.40.", /odds ratio was 1.40/i],
      ["The hazard ratio was 0.72.", /hazard ratio was 0.72/i],
    ] as const;
    for (const [sentence, expected] of cases) {
      expect(decomposeAtomicClaims(sentence)[0]?.effectSize).toMatch(expected);
    }
  });

  it("does not infer primary status from an outcome name alone", () => {
    const result = decomposeAtomicClaims("Mortality was the most frequently reported outcome.")[0];
    expect(result?.outcomeClassification).toBeNull();
    expect(result?.outcomeName).toBe("mortality");
  });

  it("rejects a fabricated sample size even when the same digits occur in an unrelated context", () => {
    const result = verifyClaimNumericalIntegrity(
      "The study enrolled 240 participants.",
      [source("1", "The follow-up lasted 240 days.")],
    );
    expect(result.valid).toBe(false);
    expect(result.unsupportedNumbers[0]?.context).toBe("sample_size");
  });

  it("rejects altered percentages, units and signed effect estimates", () => {
    expect(verifyClaimNumericalIntegrity("The risk decreased by 25%.", [source("1", "The risk decreased by 15%.")]).valid).toBe(false);
    expect(verifyClaimNumericalIntegrity("The concentration was 5 mg/L.", [source("1", "The concentration was 5 g/L.")]).valid).toBe(false);
    expect(verifyClaimNumericalIntegrity("The mean difference was -2.4.", [source("1", "The mean difference was +2.4.")]).valid).toBe(false);
  });

  it("does not treat a p-value as a sample-size fact", () => {
    const result = verifyClaimNumericalIntegrity("The study enrolled 0.03 participants.", [source("1", "p=0.03.")]);
    expect(result.valid).toBe(false);
  });

  it("does not silently normalize ambiguous thousands and decimal separators", () => {
    expect(verifyClaimNumericalIntegrity("The sample included 1,200 participants.", [source("1", "The sample included 1200 participants.")]).valid).toBe(false);
  });

  it("does not certify coordinated multi-outcome claims as a single atomic proposition", () => {
    const result = verifyClaimAgainstEvidence(
      "Treatment A increased survival and reduced recurrence.",
      [source("1", "Treatment A increased survival and reduced recurrence.")],
    );
    expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
    expect(result.atomicClaims[0]?.dimensions.atomicity).toBe("compound_or_ambiguous");
  });

  it("keeps PICO and statistical dimensions independently inspectable", () => {
    const result = decomposeAtomicClaims(
      "Among adult patients receiving Drug A compared with placebo, a randomized controlled trial enrolled 240 participants and followed them for 12 months.",
    );
    expect(result[0]?.population).toMatch(/adult patients/i);
    expect(result[0]?.interventionOrExposure).toMatch(/Drug A/i);
    expect(result[0]?.comparator).toMatch(/placebo/i);
    expect(result[0]?.studyDesign).toMatch(/randomized controlled trial/i);
    expect(result[0]?.sampleSize).toBe("240");
    expect(result[0]?.followUpDuration).toBe("12 months");
  });

  it("extracts effect size, confidence interval and p-value separately", () => {
    const result = decomposeAtomicClaims("The hazard ratio was 0.72 (95% CI 0.60 to 0.86; p=0.003).")[0];
    expect(result?.effectSize).toMatch(/hazard ratio was 0.72/i);
    expect(result?.confidenceInterval).toMatch(/95% CI 0.60 to 0.86/i);
    expect(result?.pValue).toMatch(/p=0.003/i);
  });

  it("rejects sample-size numbers that only appear as follow-up duration", () => {
    const result = verifyClaimNumericalIntegrity(
      "The study enrolled 240 participants.",
      [source("1", "Participants were followed for 240 days.")],
    );
    expect(result.valid).toBe(false);
  });

  it("rejects a p-value reused as a sample-size value", () => {
    const result = verifyClaimNumericalIntegrity(
      "The study enrolled 0.03 participants.",
      [source("1", "The p-value was 0.03.")],
    );
    expect(result.valid).toBe(false);
  });

  it("preserves units, signs and percentage values", () => {
    expect(verifyClaimNumericalIntegrity("The risk decreased by 25%.", [source("1", "The risk decreased by 15%.")]).valid).toBe(false);
    expect(verifyClaimNumericalIntegrity("The concentration was 5 mg/L.", [source("1", "The concentration was 5 g/L.")]).valid).toBe(false);
    expect(verifyClaimNumericalIntegrity("The mean difference was -2.4.", [source("1", "The mean difference was +2.4.")]).valid).toBe(false);
  });

  it("returns INSUFFICIENT_EVIDENCE when no source text exists", () => {
    expect(verifyClaimAgainstEvidence("Exposure X caused outcome Y.", [source("1", "  ")]).status).toBe("INSUFFICIENT_EVIDENCE");
  });

  it("rejects numerically identical RR and OR values as different effect measures", () => {
    const result = verifyClaimNumericalIntegrity(
      "The risk ratio was 0.72.",
      [source("1", "The odds ratio was 0.72.")],
    );
    expect(result.valid).toBe(false);
    expect(result.unsupportedNumbers[0]?.effectMeasure).toBe("RR");
    expect(result.sourceNumbers[0]?.effectMeasure).toBe("OR");
  });

  it("rejects MD and SMD interchange even when the reported number is identical", () => {
    const result = verifyClaimNumericalIntegrity(
      "The mean difference was 1.4.",
      [source("1", "The standardized mean difference was 1.4.")],
    );
    expect(result.valid).toBe(false);
  });

  it("does not assemble an effect estimate, confidence interval and p-value from different studies", () => {
    const result = verifyClaimNumericalIntegrity(
      "The hazard ratio was 0.72 (95% CI 0.60 to 0.86; p=0.003).",
      [
        source("1", "The hazard ratio was 0.72."),
        source("2", "The 95% CI was 0.60 to 0.86."),
        source("3", "The p-value was 0.003."),
      ],
    );
    expect(result.valid).toBe(false);
    expect(result.unsupportedNumbers).toHaveLength(0);
    expect(result.reason).toMatch(/different source excerpts/i);
  });

  it("accepts effect estimate, confidence interval and p-value co-located in one source excerpt", () => {
    const result = verifyClaimNumericalIntegrity(
      "The hazard ratio was 0.72 (95% CI 0.60 to 0.86; p=0.003).",
      [source("1", "The hazard ratio was 0.72 (95% CI 0.60 to 0.86; p=0.003).")],
    );
    expect(result.valid).toBe(true);
  });
});
