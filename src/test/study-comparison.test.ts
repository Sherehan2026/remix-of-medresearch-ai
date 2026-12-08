import { describe, expect, it } from "vitest";
import { getPublishedAbstractFallback } from "@/components/StudyComparison";

describe("published abstract fallback labels", () => {
  it("never treats a Background paragraph as the research objective", () => {
    const abstract = [
      { label: "BACKGROUND", text: "Clinical context only." },
      { label: "METHODS", text: "Methods text." },
    ];
    expect(getPublishedAbstractFallback(abstract, "objective")).toBeNull();
  });

  it("uses only explicitly labelled Objective, Purpose or Aim paragraphs", () => {
    const abstract = [
      { label: "BACKGROUND", text: "Context." },
      { label: "PURPOSE", text: "To evaluate the intervention." },
    ];
    expect(getPublishedAbstractFallback(abstract, "objective")).toEqual({
      label: "PURPOSE",
      text: "To evaluate the intervention.",
    });
  });

  it("returns Results as a published abstract excerpt, not an AI extraction", () => {
    const abstract = [{ label: "RESULTS", text: "The primary outcome improved." }];
    expect(getPublishedAbstractFallback(abstract, "findings")).toEqual({
      label: "RESULTS",
      text: "The primary outcome improved.",
    });
  });

  it("does not substitute unrelated abstract sections for findings", () => {
    const abstract = [{ label: "CONCLUSION", text: "A conclusion." }];
    expect(getPublishedAbstractFallback(abstract, "findings")).toBeNull();
  });
});
