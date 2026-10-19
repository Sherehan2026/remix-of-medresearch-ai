import { z } from "zod";

export const draftSchema = z.object({ draft: z.string().trim().min(10, "Enter a draft question of at least 10 characters.").max(4000, "Keep your draft under 4,000 characters.") }).strict();

// No citations, effect estimates or evidence fields are accepted.
export const refinementSchema = z.object({
  question: z.string(),
  objectives: z.array(z.string()),
  clarifications: z.array(z.string()),
}).strict();
export type Refinement = z.infer<typeof refinementSchema>;
export type PlanningSuggestion = Refinement & { kind: "planning-suggestion"; evidence: false };

export function asPlanningSuggestion(input: unknown): PlanningSuggestion {
  const parsed = refinementSchema.parse(input);
  if (!parsed.question.trim() || parsed.objectives.length === 0 || parsed.objectives.some((o) => !o.trim())) {
    throw new Error("The AI returned an incomplete suggestion. Your draft has not changed.");
  }
  return { ...parsed, question: parsed.question.trim(), objectives: parsed.objectives.slice(0, 3), clarifications: parsed.clarifications.slice(0, 4), kind: "planning-suggestion", evidence: false };
}