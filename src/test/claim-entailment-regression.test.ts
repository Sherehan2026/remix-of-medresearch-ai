import { describe, expect, it } from "vitest";
import { studyFields, validateEvidenceAnalysis, type EvidenceStudy } from "@/lib/evidence";

const makeStudy = (pmid: string, abstractText: string): EvidenceStudy => ({
  pmid,
  doi: "",
  title: `Study ${pmid}`,
  journal: "Journal",
  year: "2024",
  pubTypes: [],
  abstract: [{ label: "RESULTS", text: abstractText }],
  sourceReferences: [],
});

const first = makeStudy("101", "Exposure X was associated with outcome Y. The result was statistically significant.");
const second = makeStudy("202", "Exposure X was associated with outcome Y. The result was statistically significant.");

function baseOutput(studies: EvidenceStudy[] = [first, second]) {
  return {
    studies: studies.map((study) => ({
      pmid: study.pmid,
      ...Object.fromEntries(Object.keys(studyFields).map((field) => [field, null])),
      evidenceType: "unclear" as const,
      evidenceQuote: null,
    })),
    agreements: [] as { text: string; sources: { pmid: string; quote: string }[] }[],
    disagreements: [] as { text: string; sources: { pmid: string; quote: string }[] }[],
    limitations: [] as { kind: "reported" | "not_reported_in_abstract" | "ai_appraisal"; text: string; sources: { pmid: string; quote?: string }[] }[],
    clinicalImplications: [] as { text: string; sources: { pmid: string; quote: string }[] }[],
  };
}

describe("claim-to-evidence fail-closed regression cases", () => {
  it("accepts a complete verbatim agreement only when every cited study contains it", () => {
    const output = baseOutput();
    output.agreements = [{
      text: "Exposure X was associated with outcome Y.",
      sources: [
        { pmid: "101", quote: first.abstract[0]!.text },
        { pmid: "202", quote: second.abstract[0]!.text },
      ],
    }];
    expect(validateEvidenceAnalysis(output, [first, second]).agreements).toHaveLength(1);
  });

  it("rejects a partially supported multi-sentence claim", () => {
    const output = baseOutput();
    output.agreements = [{
      text: "Exposure X was associated with outcome Y. Exposure X prevented outcome Y.",
      sources: [
        { pmid: "101", quote: first.abstract[0]!.text },
        { pmid: "202", quote: second.abstract[0]!.text },
      ],
    }];
    expect(() => validateEvidenceAnalysis(output, [first, second])).toThrow();
  });

  it("rejects an unsupported paraphrase despite a genuine but irrelevant quotation", () => {
    const output = baseOutput();
    output.agreements = [{
      text: "The treatment cured the disease.",
      sources: [
        { pmid: "101", quote: first.abstract[0]!.text },
        { pmid: "202", quote: second.abstract[0]!.text },
      ],
    }];
    expect(() => validateEvidenceAnalysis(output, [first, second])).toThrow();
  });

  it("rejects an agreement when one cited abstract also contains an opposite-polarity statement", () => {
    const output = baseOutput();
    const conflicting = makeStudy("202", "Exposure X was associated with outcome Y. Exposure X was not associated with outcome Y.");
    output.agreements = [{
      text: "Exposure X was associated with outcome Y.",
      sources: [
        { pmid: "101", quote: first.abstract[0]!.text },
        { pmid: "202", quote: conflicting.abstract[0]!.text },
      ],
    }];
    expect(() => validateEvidenceAnalysis(output, [first, conflicting])).toThrow();
  });

  it("rejects a causal claim when the cited abstract reports association only", () => {
    const output = baseOutput();
    output.clinicalImplications = [{
      text: "Exposure X caused outcome Y.",
      sources: [{ pmid: "101", quote: first.abstract[0]!.text }],
    }];
    expect(() => validateEvidenceAnalysis(output, [first, second])).toThrow();
  });

  it("does not infer clinical importance from statistical significance alone", () => {
    const output = baseOutput();
    output.clinicalImplications = [{
      text: "The result was clinically important.",
      sources: [{ pmid: "101", quote: first.abstract[0]!.text }],
    }];
    expect(() => validateEvidenceAnalysis(output, [first, second])).toThrow();
  });

  it("fails closed on contradictory-evidence claims until claim-level contradiction checks exist", () => {
    const opposing = makeStudy("303", "Exposure X was not associated with outcome Y.");
    const output = baseOutput([first, opposing]);
    output.disagreements = [{
      text: "The studies report conflicting associations.",
      sources: [
        { pmid: "101", quote: first.abstract[0]!.text },
        { pmid: "303", quote: opposing.abstract[0]!.text },
      ],
    }];
    expect(() => validateEvidenceAnalysis(output, [first, opposing])).toThrow();
  });

  it("rejects fabricated citation identifiers", () => {
    const output = baseOutput();
    output.clinicalImplications = [{
      text: "The result was statistically significant.",
      sources: [{ pmid: "999999", quote: first.abstract[0]!.text }],
    }];
    expect(() => validateEvidenceAnalysis(output, [first, second])).toThrow();
  });

  it("does not infer absent limitations or appraise limitations from abstract-only evidence", () => {
    for (const kind of ["not_reported_in_abstract", "ai_appraisal"] as const) {
      const output = baseOutput();
      output.limitations = [{
        kind,
        text: "The study has important limitations.",
        sources: [{ pmid: "101", quote: first.abstract[0]!.text }],
      }];
      expect(() => validateEvidenceAnalysis(output, [first, second]), kind).toThrow();
    }
  });

  it("does not accept a claim supported by only one of the selected studies as a multi-study agreement", () => {
    const output = baseOutput();
    output.agreements = [{
      text: "Exposure X was associated with outcome Y.",
      sources: [{ pmid: "101", quote: first.abstract[0]!.text }],
    }];
    expect(() => validateEvidenceAnalysis(output, [first, second])).toThrow();
  });
});
