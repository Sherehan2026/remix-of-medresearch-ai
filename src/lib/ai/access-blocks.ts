export type AccessBlockRecord = {
  status: number;
  updated_at: string;
};

export type AccessBlockReadResult = {
  data: AccessBlockRecord | null;
  error: unknown | null;
};

export type AccessBlockDecision =
  | { kind: "unavailable" }
  | { kind: "blocked"; status: number }
  | { kind: "allowed" };

/** A temporary circuit breaker; stale provider errors must not lock out recovery. */
export const AI_ACCESS_BLOCK_TTL_MS = 10 * 60 * 1000;

function isActiveBlock(block: AccessBlockRecord | null, now: number): boolean {
  if (!block) return false;
  const updatedAt = Date.parse(block.updated_at);
  // Malformed or future timestamps fail closed rather than bypassing a block.
  if (!Number.isFinite(updatedAt) || updatedAt > now) return true;
  return now - updatedAt < AI_ACCESS_BLOCK_TTL_MS;
}

/**
 * Fail closed if either access-control lookup fails. Active provider-wide
 * credit exhaustion takes precedence over an active feature-specific block.
 * Expired records are evaluated independently so one stale row cannot hide
 * another still-active block.
 */
export function resolveAiAccessBlock(
  featureResult: AccessBlockReadResult,
  providerResult: AccessBlockReadResult,
  now = Date.now(),
): AccessBlockDecision {
  if (featureResult.error || providerResult.error) return { kind: "unavailable" };

  if (isActiveBlock(providerResult.data, now)) {
    return { kind: "blocked", status: providerResult.data!.status };
  }
  if (isActiveBlock(featureResult.data, now)) {
    return { kind: "blocked", status: featureResult.data!.status };
  }
  return { kind: "allowed" };
}
