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
  await assert.rejects(verifySupabaseRequest(new Request("http://localhost/protected", {
    headers: { Authorization: "Bearer forged.not.valid" },
  })), (error: unknown) => {
    const statusCode = (error as { statusCode?: number }).statusCode;
    // Supabase may classify an unverifiable local token as an auth rejection (401)
    // or an unavailable verification response (503); either must fail closed.
    return statusCode === 401 || statusCode === 503;
  });

  console.log("PASS: production verifier accepted a real local authenticated JWT and rejected missing, forged, and expired credentials.");
} finally {
  if (userId) {
    const removed = await admin.auth.admin.deleteUser(userId);
    if (removed.error) {
      console.error("Failed to clean up temporary local Auth user:", removed.error.message);
      process.exitCode = 1;
    }
  }
}
