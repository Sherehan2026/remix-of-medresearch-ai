import { describe, it, expect } from "vitest";
import { broaderQueries } from "@/lib/pubmed";

describe("broaderQueries", () => {
  it("strips field tags and quotes, then falls back to OR", () => {
    const q = broaderQueries('"metformin" AND colorectal[ti] neoplasm');
    expect(q[0]).toBe("metformin colorectal neoplasm");
    expect(q.at(-1)).toBe("metformin[tiab] OR colorectal[tiab] OR neoplasm[tiab]");
  });
  it("returns nothing new for a single plain word", () => {
    expect(broaderQueries("asthma")).toEqual([]);
  });
});
