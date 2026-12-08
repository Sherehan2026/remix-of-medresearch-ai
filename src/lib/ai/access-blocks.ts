export type AccessBlockReadResult = {
  data: { status: number } | null;
  error: unknown | null;
};

export type AccessBlockDecision =
  | { kind: "unavailable" }
  | { kind: "blocked"; status: number }
  | { kind: "allowed" };

/**
 * Fail closed if either access-control lookup fails. Provider-wide credit
 * exhaustion takes precedence over a feature-specific authorization block.
 */
export function resolveAiAccessBlock(
  featureResult: AccessBlockReadResult,
  providerResult: AccessBlockReadResult,
): AccessBlockDecision {
  if (featureResult.error || providerResult.error) return { kind: "unavailable" };

  const block = providerResult.data ?? featureResult.data;
  return block ? { kind: "blocked", status: block.status } : { kind: "allowed" };
}
