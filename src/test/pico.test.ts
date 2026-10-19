import { describe, expect, it } from "vitest";
import { asPlanningSuggestion, draftSchema } from "@/lib/pico";

describe("PICO planning boundaries", () => {
  it("classifies every refinement as planning support, never evidence", () => {
    const suggestion = asPlanningSuggestion({ question: "In adults with asthma, how does treatment A compare with treatment B for exacerbations?", objectives: ["Compare exacerbation rates."], clarifications: [] });
    expect(suggestion.kind).toBe("planning-suggestion");
    expect(suggestion.evidence).toBe(false);
  });
  it("rejects evidence fields rather than accepting fabricated citations", () => {
    expect(() => asPlanningSuggestion({ question: "Question?", objectives: ["Assess outcomes."], clarifications: [], citations: ["PMID:12345"] })).toThrow();
  });
  it("keeps focused objectives to three", () => {
    expect(asPlanningSuggestion({ question: "Question?", objectives: ["A", "B", "C", "D"], clarifications: [] }).objectives).toEqual(["A", "B", "C"]);
  });
  it("does not turn empty or refused output into a suggestion", () => {
    expect(() => asPlanningSuggestion({ question: "", objectives: [], clarifications: [] })).toThrow();
  });
  it("validates drafts before an AI request", () => {
    expect(draftSchema.safeParse({ draft: " " }).success).toBe(false);
    expect(draftSchema.safeParse({ draft: "In adults with asthma, does treatment A reduce exacerbations compared with B?" }).success).toBe(true);
  });
});