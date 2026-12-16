import { afterEach, describe, expect, it, vi } from "vitest";
import { DraftStorageLockUnavailableError, withDraftStorageLock } from "@/lib/draft-storage-lock";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("account-scoped extraction storage lock", () => {
  it("uses the same exclusive lock name for operations on the same account key", async () => {
    const request = vi.fn(async (_name: string, _options: LockOptions, callback: () => unknown) => callback());
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });

    await withDraftStorageLock("medresearch.extraction.v1.account-a", () => "saved");
    await withDraftStorageLock("medresearch.extraction.v1.account-a", () => "recovered");

    expect(request.mock.calls.map(([name, options]) => [name, options.mode])).toEqual([
      ["medresearch:extraction:medresearch.extraction.v1.account-a", "exclusive"],
      ["medresearch:extraction:medresearch.extraction.v1.account-a", "exclusive"],
    ]);
  });

  it("does not share a lock between different account keys", async () => {
    const request = vi.fn(async (_name: string, _options: LockOptions, callback: () => unknown) => callback());
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });

    await withDraftStorageLock("draft.account-a", () => undefined);
    await withDraftStorageLock("draft.account-b", () => undefined);

    expect(request.mock.calls[0]?.[0]).not.toBe(request.mock.calls[1]?.[0]);
  });

  it("fails closed when Web Locks are unavailable", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });

    await expect(withDraftStorageLock("draft.account-a", () => undefined))
      .rejects.toBeInstanceOf(DraftStorageLockUnavailableError);
  });

  it("rejects empty keys rather than creating a shared global lock", async () => {
    await expect(withDraftStorageLock(" ", () => undefined)).rejects.toThrow("non-empty");
  });

  it("releases the lock when the protected operation rejects", async () => {
    const request = vi.fn(async (_name: string, _options: LockOptions, callback: () => unknown) => callback());
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    const failure = new Error("storage write failed");

    await expect(withDraftStorageLock("draft.account-a", () => { throw failure; })).rejects.toBe(failure);
    expect(request).toHaveBeenCalledOnce();
  });
});
