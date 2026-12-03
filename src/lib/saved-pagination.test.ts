import { describe, expect, it, vi } from "vitest";
import { fetchAllPages } from "./saved-pagination";

describe("fetchAllPages", () => {
  it("retrieves records beyond the first page without truncation", async () => {
    const records = Array.from({ length: 1201 }, (_, index) => index);
    const fetchPage = vi.fn(async (offset: number, limit: number) => records.slice(offset, offset + limit));
    const result = await fetchAllPages(fetchPage, 500);
    expect(result).toEqual(records);
    expect(fetchPage.mock.calls.map(([offset]) => offset)).toEqual([0, 500, 1000]);
  });

  it("does not request an unnecessary extra page when the last page is short", async () => {
    const fetchPage = vi.fn(async (offset: number, limit: number) => [1, 2, 3].slice(offset, offset + limit));
    await expect(fetchAllPages(fetchPage, 10)).resolves.toEqual([1, 2, 3]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid page sizes", async () => {
    const fetchPage = vi.fn();
    await expect(fetchAllPages(fetchPage, 0)).rejects.toThrow("positive integer");
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("propagates page errors rather than returning an incomplete collection", async () => {
    const fetchPage = vi.fn().mockRejectedValue(new Error("database unavailable"));
    await expect(fetchAllPages(fetchPage, 100)).rejects.toThrow("database unavailable");
  });
});
