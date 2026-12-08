import { describe, expect, it } from "vitest";
import { isCurrentEvidenceRequest } from "@/components/EvidenceAnalysis";

describe("evidence analysis request identity", () => {
  it("accepts a response only for the still-selected study signature", () => {
    expect(isCurrentEvidenceRequest("studies-A", "studies-A", false)).toBe(true);
  });

  it("rejects a late response after the selected studies change", () => {
    expect(isCurrentEvidenceRequest("studies-A", "studies-B", false)).toBe(false);
  });

  it("rejects an aborted response even when the selection is unchanged", () => {
    expect(isCurrentEvidenceRequest("studies-A", "studies-A", true)).toBe(false);
  });
});
