import { afterEach, describe, expect, it, vi } from "vitest";
import { DraftStorageLockUnavailableError, withDraftStorageLock } from "@/lib/draft-storage-lock";

const originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");

afterEach(() => {
  vi.restoreAllMocks();
  if (originalLocksDescriptor) Object.defineProperty(navigator, "locks", originalLocksDescriptor);
  else Reflect.deleteProperty(navigator, "locks");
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


  it("serializes overlapping operations sharing the same account lock", async () => {
    const queues = new Map<string, Promise<void>>();
    const request = vi.fn(async (name: string, _options: LockOptions, callback: () => unknown) => {
      const previous = queues.get(name) ?? Promise.resolve();
      let release!: () => void;
      const current = new Promise<void>((resolve) => { release = resolve; });
      queues.set(name, current);
      await previous;
      try {
        return await callback();
      } finally {
        release();
        if (queues.get(name) === current) queues.delete(name);
      }
    });
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    const events: string[] = [];
    let finishFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { finishFirst = resolve; });
    const first = withDraftStorageLock("draft.account-a", async () => {
      events.push("first-start");
      await firstGate;
      events.push("first-end");
    });
    const second = withDraftStorageLock("draft.account-a", async () => {
      events.push("second-start");
      events.push("second-end");
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["first-start"]);
    finishFirst();
    await Promise.all([first, second]);
    expect(events).toEqual(["first-start", "first-end", "second-start", "second-end"]);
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
