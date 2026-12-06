import { describe, expect, it } from "vitest";
import { hmacIdentifier, isValidIpAddress } from "./rate-limit.server";

describe("anonymous AI rate-limit identity validation", () => {
  it.each([
    "192.0.2.1",
    "203.0.113.42",
    "2001:db8::1",
    "::1",
    "::ffff:192.0.2.10",
  ])("accepts a valid IP address: %s", (value) => {
    expect(isValidIpAddress(value)).toBe(true);
  });

  it.each([
    "",
    "not-an-ip",
    "256.0.0.1",
    "192.0.2.1, 198.51.100.2",
    "192.0.2.1:8080",
    "https://192.0.2.1",
    "2001:db8::zz",
    "1.2.3",
    "1.2.3.4.5",
  ])("rejects an invalid or forwarded IP value: %s", (value) => {
    expect(isValidIpAddress(value)).toBe(false);
  });

  it("creates a stable SHA-256 HMAC digest without storing the raw IP", async () => {
    const first = await hmacIdentifier("a".repeat(32), "192.0.2.1");
    const second = await hmacIdentifier("a".repeat(32), "192.0.2.1");
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toContain("192.0.2.1");
  });

  it("changes the digest when the server secret changes", async () => {
    const first = await hmacIdentifier("a".repeat(32), "192.0.2.1");
    const second = await hmacIdentifier("b".repeat(32), "192.0.2.1");
    expect(first).not.toBe(second);
  });
});
