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

/**
 * Fail closed if either access-control lookup fails. A malformed timestamp is
 * treated as active (blocked), never as permission to bypass the circuit breaker.
 * Provider-wide credit exhaustion takes precedence over a feature-specific block.
 */
export function resolveAiAccessBlock(
  featureResult: AccessBlockReadResult,
  providerResult: AccessBlockReadResult,
  now = Date.now(),
): AccessBlockDecision {
  if (featureResult.error || providerResult.error) return { kind: "unavailable" };

  const block = providerResult.data ?? featureResult.data;
  if (!block) return { kind: "allowed" };

  const updatedAt = Date.parse(block.updated_at);
  if (Number.isFinite(updatedAt) && now - updatedAt >= AI_ACCESS_BLOCK_TTL_MS) {
    return { kind: "allowed" };
  }

  return { kind: "blocked", status: block.status };
}
