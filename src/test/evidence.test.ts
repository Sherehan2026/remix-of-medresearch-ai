import { describe, expect, it } from "vitest";
import { evidenceInputSchema, studyFields, toggleComparisonSelection, validateEvidenceAnalysis, type EvidenceStudy } from "@/lib/evidence";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Required evidence test fixture is missing.");
  return value;
}
const studies: [EvidenceStudy, EvidenceStudy] = [
  { pmid: "123", title: "Cell study", year: "2020", journal: "Journal", pubTypes: [], abstract: [{ label: "Methods", text: "Cultured human cells were exposed to compound A. The sample included 20 cultures." }] },
  { pmid: "456", title: "Human study", year: "2021", journal: "Journal", pubTypes: ["Randomized Controlled Trial"], abstract: [{ label: "Methods", text: "Adults were randomly assigned to treatment or placebo. The sample included 40 adults." }] },
];
function output() {
  return { studies: studies.map((s, i) => ({ pmid: s.pmid, ...Object.fromEntries(Object.keys(studyFields).map((key) => [key, null])), evidenceType: i ? "clinical" : "in-vitro", evidenceQuote: required(s.abstract[0]).text })), agreements: [], disagreements: [], limitations: [], clinicalImplications: [] };
}
describe("Evidence safeguards", () => {
  it("accepts exactly 2–4 distinct saved studies, not 1 or 5", () => {
    expect(evidenceInputSchema.safeParse({ studies }).success).toBe(true);
    expect(evidenceInputSchema.safeParse({ studies: [studies[0]] }).success).toBe(false);
    expect(evidenceInputSchema.safeParse({ studies: [studies[0], studies[0]] }).success).toBe(false);
    expect(evidenceInputSchema.safeParse({ studies: Array.from({ length: 5 }, (_, i) => ({ ...studies[0], pmid: String(i + 1) })) }).success).toBe(false);
    expect(evidenceInputSchema.safeParse({ studies: Array.from({ length: 4 }, (_, i) => ({ ...studies[0], pmid: String(i + 1) })) }).success).toBe(true);
  });
  it("accepts stable non-PubMed identifiers without pretending they are PMIDs", () => {
    const doiStudy = { ...studies[0], pmid: "DOI:10.1000/example" };
    expect(evidenceInputSchema.safeParse({ studies: [doiStudy, studies[1]] }).success).toBe(true);
  });
  it("does not replace existing selections when a fifth study is selected", () => {
    expect(toggleComparisonSelection(["1", "2", "3", "4"], "5")).toEqual(["1", "2", "3", "4"]);
    expect(toggleComparisonSelection(["1", "2", "3", "4"], "2")).toEqual(["1", "3", "4"]);
  });
  it("distinguishes in-vitro and clinical evidence without labeling AI interpretation as published evidence", () => {
    const result = validateEvidenceAnalysis(output(), studies);
    expect(result.studies.map((s) => s.evidenceType)).toEqual(["in-vitro", "clinical"]);
    expect(result.publishedEvidence).toBe(false);
    expect(result.kind).toBe("ai-interpretation");
  });
  it("preserves missing sample sizes as unavailable and rejects invented numbers in study data", () => {
    const result = validateEvidenceAnalysis(output(), studies);
    expect(required(result.studies[0]).sampleSize).toBeNull();
    const bad = output(); Object.assign(required(bad.studies[0]), { sampleSize: "1000 participants" });
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects unknown study IDs and fabricated source excerpts", () => {
    const bad = output(); const first = required(bad.studies[0]); first.pmid = "999";
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
    first.pmid = "123"; first.evidenceQuote = "A clinical trial proved benefit.";
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects title-only and publication-type-only citations as evidence", () => {
    const titleOnly = { ...output(), clinicalImplications: [{ text: "A claim supported only by the title.", sources: [{ pmid: "123", quote: "Cell study" }] }] };
    expect(() => validateEvidenceAnalysis(titleOnly, studies)).toThrow();
    const typeOnly = { ...output(), limitations: [{ text: "A claim supported only by publication type.", sources: [{ pmid: "456", quote: "Randomized Controlled Trial" }] }] };
    expect(() => validateEvidenceAnalysis(typeOnly, studies)).toThrow();
    const classification = output();
    required(classification.studies[1]).evidenceQuote = "Randomized Controlled Trial";
    expect(() => validateEvidenceAnalysis(classification, studies)).toThrow();
  });
  it("does not accept title-only claims as reported numerical results", () => {
    const bad = output(); Object.assign(required(bad.studies[0]), { numericalResults: "Cell study" });
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("requires two studies to support a claimed agreement", () => {
    const bad = { ...output(), agreements: [{ text: "Similar designs.", sources: [{ pmid: "123", quote: required(studies[0].abstract[0]).text }] }] };
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects unsupported statistics in interpretations", () => {
    const bad = { ...output(), clinicalImplications: [{ text: "There were 999 participants.", sources: [{ pmid: "456", quote: required(studies[1].abstract[0]).text }] }] };
    expect(() => validateEvidenceAnalysis(bad, studies)).toThrow();
  });
  it("rejects empty, refused or unexpected result structures", () => {
    expect(() => validateEvidenceAnalysis(undefined, studies)).toThrow();
    expect(() => validateEvidenceAnalysis({ ...output(), citations: ["Invented"] }, studies)).toThrow();
  });
});