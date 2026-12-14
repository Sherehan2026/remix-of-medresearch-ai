import { z } from "zod";

export const draftSchema = z
  .object({
    draft: z
      .string()
      .trim()
      .min(10, "Enter a draft question of at least 10 characters.")
      .max(4000, "Keep your draft under 4,000 characters."),
  })
  .strict();

// No citations, effect estimates or evidence fields are accepted.
export const refinementSchema = z
  .object({
    question: z.string().max(1200),
    objectives: z.array(z.string().trim().min(1).max(500)).max(20),
    clarifications: z.array(z.string().trim().min(1).max(300)).max(20),
  })
  .strict();

export type Refinement = z.infer<typeof refinementSchema>;
export type PlanningSuggestion = Refinement & { kind: "planning-suggestion"; evidence: false };

export function asPlanningSuggestion(input: unknown): PlanningSuggestion {
  const parsed = refinementSchema.parse(input);
  const question = parsed.question.trim();
  const objectives = parsed.objectives.map((objective) => objective.trim());
  const clarifications = parsed.clarifications.map((clarification) => clarification.trim());
  // A clarification-only response is valid when the draft lacks enough PICO
  // detail. Never force the model to invent a question or objectives.
  const hasCompleteSuggestion = Boolean(question) && objectives.length > 0;
  const hasClarificationOnly = !question && objectives.length === 0 && clarifications.length > 0;
  if (
    (!hasCompleteSuggestion && !hasClarificationOnly) ||
    objectives.some((objective) => !objective) ||
    clarifications.some((clarification) => !clarification)
  ) {
    throw new Error("The AI returned an incomplete suggestion. Your draft has not changed.");
  }
  return {
    question,
    objectives: objectives.slice(0, 3),
    clarifications: clarifications.slice(0, 4),
    kind: "planning-suggestion",
    evidence: false,
  };
}
