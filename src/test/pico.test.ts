import { describe, expect, it } from "vitest";
import { asPlanningSuggestion, draftSchema, refinementSchema } from "@/lib/pico";

describe("PICO draft validation", () => {
  it("trims a valid research question draft", () => {
    expect(draftSchema.parse({ draft: "  In adults, does intervention A affect outcome B?  " })).toEqual({
      draft: "In adults, does intervention A affect outcome B?",
    });
  });

  it("rejects drafts that are too short or too long", () => {
    expect(draftSchema.safeParse({ draft: "short" }).success).toBe(false);
    expect(draftSchema.safeParse({ draft: "x".repeat(4001) }).success).toBe(false);
  });

  it("rejects unexpected input fields", () => {
    expect(draftSchema.safeParse({ draft: "A sufficiently long research question", userId: "other-user" }).success).toBe(false);
  });
});

describe("PICO refinement response validation", () => {
  it("accepts a structured question with focused objectives and labels it as planning, not evidence", () => {
    const result = asPlanningSuggestion({
      question: "In adults with condition X, is exposure Y associated with outcome Z?",
      objectives: ["Estimate the association between Y and Z."],
      clarifications: ["Specify the study setting."],
    });

    expect(result).toEqual({
      question: "In adults with condition X, is exposure Y associated with outcome Z?",
      objectives: ["Estimate the association between Y and Z."],
      clarifications: ["Specify the study setting."],
      kind: "planning-suggestion",
      evidence: false,
    });
  });

  it("allows clarification-only output when the draft lacks enough detail", () => {
    expect(asPlanningSuggestion({
      question: "",
      objectives: [],
      clarifications: ["Who is the target population?"],
    })).toMatchObject({
      question: "",
      objectives: [],
      clarifications: ["Who is the target population?"],
      evidence: false,
    });
  });

  it("rejects an empty response instead of inventing a question or objectives", () => {
    expect(() => asPlanningSuggestion({
      question: "",
      objectives: [],
      clarifications: [],
    })).toThrow(/incomplete suggestion/i);
  });

  it("rejects malformed response fields and oversized content", () => {
    expect(refinementSchema.safeParse({
      question: "A valid-looking question",
      objectives: ["Objective"],
      clarifications: [],
      citations: ["10.1234/example"],
    }).success).toBe(false);

    expect(refinementSchema.safeParse({
      question: "x".repeat(1201),
      objectives: ["Objective"],
      clarifications: [],
    }).success).toBe(false);
  });

  it("caps accepted objectives and clarifications to the displayed limits", () => {
    const result = asPlanningSuggestion({
      question: "A focused research question?",
      objectives: ["One", "Two", "Three", "Four"],
      clarifications: ["A", "B", "C", "D", "E"],
    });

    expect(result.objectives).toEqual(["One", "Two", "Three"]);
    expect(result.clarifications).toEqual(["A", "B", "C", "D"]);
  });

  it("trims whitespace from every accepted suggestion field", () => {
    const result = asPlanningSuggestion({
      question: "  Research question?  ",
      objectives: ["  Primary objective  "],
      clarifications: ["  Clarify timeframe  "],
    });

    expect(result.question).toBe("Research question?");
    expect(result.objectives).toEqual(["Primary objective"]);
    expect(result.clarifications).toEqual(["Clarify timeframe"]);
  });
});
