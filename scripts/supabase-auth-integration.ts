import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { verifySupabaseRequest } from "../src/integrations/supabase/auth-middleware.custom.ts";

const url = process.env.SUPABASE_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const jwtSecret = process.env.JWT_SECRET;
assert.ok(url && publishableKey && serviceRoleKey && jwtSecret, "Only ephemeral local Supabase credentials are accepted by this isolated CI job");
assert.ok(["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname), "Auth integration must target the isolated local Supabase instance");

const admin = createClient(url, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
const client = createClient(url, publishableKey, { auth: { autoRefreshToken: false, persistSession: false } });

function createExpiredLocalJwt(subject: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    aud: "authenticated",
    exp: now - 60,
    iat: now - 120,
    iss: "supabase",
    role: "authenticated",
    sub: subject,
  })).toString("base64url");
  const unsigned = `${header}.${payload}`;
  const signature = createHmac("sha256", jwtSecret).update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

function createFutureExpInvalidSignatureJwt(subject: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    aud: "authenticated",
    exp: now + 3600,
    iat: now,
    iss: "supabase",
    role: "authenticated",
    sub: subject,
  })).toString("base64url");
  const unsigned = `${header}.${payload}`;
  // Deliberately sign with a different secret: plausible claims must not authenticate.
  const signature = createHmac("sha256", "not-the-local-jwt-secret").update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}
const email = `middleware-${randomUUID()}@example.test`;
const password = `Local-Test-${randomUUID()}-aA1!`;
let userId: string | undefined;

try {
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(created.error);
  userId = created.data.user?.id;
  assert.ok(userId);

  const login = await client.auth.signInWithPassword({ email, password });
  assert.ifError(login.error);
  const token = login.data.session?.access_token;
  assert.ok(token);

  const verified = await verifySupabaseRequest(new Request("http://localhost/protected", {
    headers: { Authorization: `Bearer ${token}` },
  }));
  assert.equal(verified.userId, userId);
  assert.equal(verified.claims.role, "authenticated");

  const expiredToken = createExpiredLocalJwt(userId);
  await assert.rejects(
    verifySupabaseRequest(new Request("http://localhost/protected", {
      headers: { Authorization: `Bearer ${expiredToken}` },
    })),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 401,
    "an expired but correctly signed local JWT must be rejected",
  );

  await assert.rejects(verifySupabaseRequest(new Request("http://localhost/protected")),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 401);
  const forgedFutureExpToken = createFutureExpInvalidSignatureJwt(userId);
  await assert.rejects(
    verifySupabaseRequest(new Request("http://localhost/protected", {
      headers: { Authorization: `Bearer ${forgedFutureExpToken}` },
    })),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 401,
    "a future exp claim with an invalid signature must be rejected as 401",
  );

  const expOnlyToken = forgedFutureExpToken.split(".").slice(0, 2).join(".");
  await assert.rejects(
    verifySupabaseRequest(new Request("http://localhost/protected", {
      headers: { Authorization: `Bearer ${expOnlyToken}.eA` },
    })),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 401,
    "a token containing plausible exp claims without a valid signature must be rejected as 401",
  );

  const originalFetch = globalThis.fetch;
  try {
    // RS256 forces getClaims() to resolve the signing key through the JWKS endpoint.
    // Simulate that network dependency failing; do not use a locally verifiable HS256 token.
    const header = Buffer.from(JSON.stringify({
      alg: "RS256",
      kid: "unavailable-network-test-key",
      typ: "JWT",
    })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
      aud: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
      iss: new URL(url).origin + "/auth/v1",
      role: "authenticated",
      sub: userId,
    })).toString("base64url");
    const unavailableNetworkToken = `${header}.${payload}.c2ltdWxhdGVkLW5ldHdvcms`;

    globalThis.fetch = async () => {
      throw new TypeError("simulated Auth JWKS network outage");
    };
    await assert.rejects(
      verifySupabaseRequest(new Request("http://localhost/protected", {
        headers: { Authorization: `Bearer ${unavailableNetworkToken}` },
      })),
      (error: unknown) => (error as { statusCode?: number }).statusCode === 503,
      "an Auth JWKS network failure must remain a 503, not be misclassified as an invalid credential",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("PASS: production verifier accepted a real local authenticated JWT; rejected missing, expired, invalid-signature, and exp-only credentials with 401; and classified Auth network unavailability as 503.");
} finally {
  if (userId) {
    const removed = await admin.auth.admin.deleteUser(userId);
    if (removed.error) {
      console.error("Failed to clean up temporary local Auth user:", removed.error.message);
      process.exitCode = 1;
    }
  }
}
