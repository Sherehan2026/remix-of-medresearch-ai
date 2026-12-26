import { describe, expect, it } from "vitest";
import { asPlanningSuggestion, draftSchema } from "@/lib/pico";

describe("PICO planning boundaries", () => {
  it("classifies every refinement as planning support, never evidence", () => {
    const suggestion = asPlanningSuggestion({
      question: "In adults with asthma, how does treatment A compare with treatment B for exacerbations?",
      objectives: ["Compare exacerbation rates."],
      clarifications: [],
    });
    expect(suggestion.kind).toBe("planning-suggestion");
    expect(suggestion.evidence).toBe(false);
  });

  it("rejects evidence fields rather than accepting fabricated citations", () => {
    expect(() =>
      asPlanningSuggestion({
        question: "Question?",
        objectives: ["Assess outcomes."],
        clarifications: [],
        citations: ["PMID:12345"],
      }),
    ).toThrow();
  });

  it("keeps focused objectives to three", () => {
    expect(
      asPlanningSuggestion({
        question: "Question?",
        objectives: ["A", "B", "C", "D"],
        clarifications: [],
      }).objectives,
    ).toEqual(["A", "B", "C"]);
  });

  it("accepts clarification-only output when the draft lacks enough PICO detail", () => {
    const suggestion = asPlanningSuggestion({
      question: "",
      objectives: [],
      clarifications: ["Which population should the question focus on?", "What outcome should be measured?"],
    });
    expect(suggestion.question).toBe("");
    expect(suggestion.objectives).toEqual([]);
    expect(suggestion.clarifications).toHaveLength(2);
    expect(suggestion.evidence).toBe(false);
  });

  it("does not turn empty or structurally incomplete output into a suggestion", () => {
    expect(() => asPlanningSuggestion({ question: "", objectives: [], clarifications: [] })).toThrow();
    expect(() =>
      asPlanningSuggestion({ question: "", objectives: ["Assess outcomes."], clarifications: [] }),
    ).toThrow();
    expect(() =>
      asPlanningSuggestion({ question: "Question?", objectives: [""], clarifications: [] }),
    ).toThrow();
  });

  it("rejects unbounded question, objective and clarification text", () => {
    expect(() =>
      asPlanningSuggestion({
        question: "Q".repeat(1201),
        objectives: ["Assess outcomes."],
        clarifications: [],
      }),
    ).toThrow();
    expect(() =>
      asPlanningSuggestion({
        question: "Question?",
        objectives: ["O".repeat(501)],
        clarifications: [],
      }),
    ).toThrow();
    expect(() =>
      asPlanningSuggestion({
        question: "",
        objectives: [],
        clarifications: ["C".repeat(301)],
      }),
    ).toThrow();
  });

  it("rejects excessive objective and clarification counts before truncation", () => {
    expect(() =>
      asPlanningSuggestion({
        question: "Question?",
        objectives: Array.from({ length: 21 }, (_, index) => `Objective ${index + 1}`),
        clarifications: [],
      }),
    ).toThrow();
    expect(() =>
      asPlanningSuggestion({
        question: "",
        objectives: [],
        clarifications: Array.from({ length: 21 }, (_, index) => `Clarification ${index + 1}`),
      }),
    ).toThrow();
  });

  it("validates drafts before an AI request", () => {
    expect(draftSchema.safeParse({ draft: " " }).success).toBe(false);
    expect(
      draftSchema.safeParse({
        draft: "In adults with asthma, does treatment A reduce exacerbations compared with B?",
      }).success,
    ).toBe(true);
  });
});
