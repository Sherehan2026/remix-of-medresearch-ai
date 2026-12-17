export class DraftStorageLockUnavailableError extends Error {
  constructor() {
    super("This browser does not support cross-tab draft locking. Export the extraction data before continuing; saving or changing protected recovery copies is disabled.");
    this.name = "DraftStorageLockUnavailableError";
  }
}

/**
 * Serialize read/validate/write operations for one account-scoped browser draft.
 * Web Locks is deliberately required: a localStorage lease cannot provide an
 * atomic compare-and-swap and would recreate the race this helper prevents.
 */
export async function withDraftStorageLock<T>(
  storageKey: string,
  operation: () => T | Promise<T>,
): Promise<T> {
  if (!storageKey.trim()) throw new TypeError("A non-empty draft storage key is required.");
  if (typeof navigator === "undefined" || !navigator.locks?.request) {
    throw new DraftStorageLockUnavailableError();
  }
  return navigator.locks.request(
    `medresearch:extraction:${storageKey}`,
    { mode: "exclusive" },
    operation,
  );
}
