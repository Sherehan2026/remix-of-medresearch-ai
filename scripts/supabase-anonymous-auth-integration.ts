import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const databaseUrl = process.env.SUPABASE_DB_URL;
const jwtSecret = process.env.JWT_SECRET;

assert.ok(url && anonKey && serviceRoleKey && databaseUrl && jwtSecret,
  "Anonymous Auth integration requires ephemeral local Supabase credentials");
const apiHost = new URL(url).hostname;
const dbHost = new URL(databaseUrl).hostname;
assert.ok(["127.0.0.1", "localhost", "::1"].includes(apiHost),
  "Anonymous Auth integration must target isolated local Supabase, never a hosted project");
assert.ok(["127.0.0.1", "localhost", "::1"].includes(dbHost),
  "PostgreSQL identity proof must target the isolated local database");

const issuer = `${new URL(url).origin}/auth/v1`;
const admin = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const makeGuestClient = () => createClient(url, anonKey, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});
const db = postgres(databaseUrl, { max: 1, ssl: false });
const createdUserIds: string[] = [];
const projectIds: string[] = [];
const studyIds: string[] = [];

function decodePayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  assert.equal(parts.length, 3, "Supabase must return a compact JWT");
  return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
}

function makeExpiredLocalJwt(subject: string, claims: Record<string, unknown>): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    aud: claims.aud,
    exp: now - 60,
    iat: now - 120,
    iss: claims.iss,
    role: "authenticated",
    sub: subject,
    is_anonymous: true,
  })).toString("base64url");
  const unsigned = `${header}.${payload}`;
  const signature = createHmac("sha256", jwtSecret).update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

async function createGuest(label: string) {
  const client = makeGuestClient();
  const signedIn = await client.auth.signInAnonymously();
  assert.ifError(signedIn.error, `signInAnonymously for Guest ${label}`);
  const user = signedIn.data.user;
  const token = signedIn.data.session?.access_token;
  assert.ok(user?.id, `Guest ${label} must have a real Supabase Auth user id`);
  assert.ok(token, `Guest ${label} must receive a real Supabase-issued JWT`);
  assert.equal(user.is_anonymous, true, `Guest ${label} must be marked anonymous by Auth`);
  createdUserIds.push(user.id);

  const verifiedClaims = await client.auth.getClaims(token);
  assert.ifError(verifiedClaims.error, `verify Guest ${label} JWT signature and claims`);
  const claims = verifiedClaims.data?.claims as Record<string, unknown> | undefined;
  assert.ok(claims, `Guest ${label} JWT claims must be available after verification`);
  assert.equal(claims.sub, user.id, `Guest ${label} sub must match Auth user.id`);
  assert.equal(claims.iss, issuer, `Guest ${label} JWT issuer must be the local Auth endpoint`);
  assert.equal(claims.aud, "authenticated", `Guest ${label} aud must be authenticated`);
  assert.equal(claims.role, "authenticated", `Guest ${label} PostgreSQL role claim must be authenticated`);
  assert.equal(claims.is_anonymous, true, `Guest ${label} must carry is_anonymous=true`);
  assert.ok(typeof claims.iat === "number" && claims.iat <= Math.floor(Date.now() / 1000),
    `Guest ${label} JWT iat must be valid`);
  assert.ok(typeof claims.exp === "number" && claims.exp > Math.floor(Date.now() / 1000),
    `Guest ${label} JWT exp must be in the future`);

  const verifiedUser = await client.auth.getUser(token);
  assert.ifError(verifiedUser.error, `verify Guest ${label} token against Auth user endpoint`);
  assert.equal(verifiedUser.data.user?.id, user.id);
  assert.equal(verifiedUser.data.user?.is_anonymous, true);
  return { client, id: user.id, token, claims };
}

async function provePostgresIdentity(label: string, token: string, expectedId: string) {
  const claims = decodePayload(token);
  const rows = await db.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`;
    return tx`select
      auth.uid()::text as uid,
      auth.jwt()->>'is_anonymous' as is_anonymous,
      auth.jwt()->>'role' as role,
      auth.jwt()->>'aud' as aud,
      auth.jwt()->>'iss' as iss`;
  });
  const identity = rows[0];
  assert.equal(identity.uid, expectedId, `PostgreSQL auth.uid() must match Guest ${label}`);
  assert.equal(identity.is_anonymous, "true");
  assert.equal(identity.role, "authenticated");
  assert.equal(identity.aud, "authenticated");
  assert.equal(identity.iss, issuer);
  return identity;
}

function isRlsDenial(error: { code?: string; status?: number; message?: string }) {
  return error.code === "42501" || error.status === 401 || error.status === 403 ||
    /row-level security|permission denied/i.test(error.message ?? "");
}

async function createProjectFixture(userId: string, label: string) {
  const result = await admin.from("research_projects").insert({
    title: `anonymous-auth-fixture-project-${label}-${randomUUID()}`,
    user_id: userId,
  }).select("id").single();
  assert.ifError(result.error, `create isolated fixture project for Guest ${label}`);
  assert.ok(result.data?.id);
  projectIds.push(result.data.id);
  return result.data.id as string;
}

async function createStudyFixture(userId: string, projectId: string, label: string) {
  const result = await admin.from("saved_studies").insert({
    title: `anonymous-auth-fixture-study-${label}-${randomUUID()}`,
    user_id: userId,
    project_id: projectId,
    pmid: `anonymous-fixture-${randomUUID()}`,
  }).select("id").single();
  assert.ifError(result.error, `create isolated fixture study for Guest ${label}`);
  assert.ok(result.data?.id);
  studyIds.push(result.data.id);
  return result.data.id as string;
}

async function attemptGuestInsert(
  client: ReturnType<typeof makeGuestClient>,
  table: "research_projects" | "saved_studies",
  row: Record<string, unknown>,
  label: string,
) {
  const result = await client.from(table).insert(row).select("id").single();
  if (result.error) {
    assert.ok(isRlsDenial(result.error),
      `${label} must either succeed or be rejected specifically by database authorization; got ${result.error.code ?? "unknown"}`);
    return "denied";
  }
  assert.ok(result.data?.id, `${label} must return its inserted row`);
  if (table === "research_projects") projectIds.push(result.data.id);
  else studyIds.push(result.data.id);
  return "allowed";
}

async function readRows(
  client: ReturnType<typeof makeGuestClient>,
  table: "research_projects" | "saved_studies",
  label: string,
) {
  const result = await client.from(table).select("id,user_id");
  if (result.error) {
    assert.ok(isRlsDenial(result.error),
      `SELECT ${table} for ${label} must succeed or be rejected by authorization`);
    return { status: "denied", rows: [] as Array<{ id: string; user_id: string }> };
  }
  return { status: "queried", rows: (result.data ?? []) as Array<{ id: string; user_id: string }> };
}

async function cleanup() {
  if (studyIds.length) {
    const result = await admin.from("saved_studies").delete().in("id", studyIds);
    if (result.error) { console.error("Failed to clean anonymous test studies:", result.error.message); process.exitCode = 1; }
  }
  if (projectIds.length) {
    const result = await admin.from("research_projects").delete().in("id", projectIds);
    if (result.error) { console.error("Failed to clean anonymous test projects:", result.error.message); process.exitCode = 1; }
  }
  for (const userId of createdUserIds) {
    const result = await admin.auth.admin.deleteUser(userId);
    if (result.error) { console.error("Failed to clean anonymous test Auth user:", result.error.message); process.exitCode = 1; }
  }
  await db.end({ timeout: 5 });
}

try {
  const guestA = await createGuest("A");
  const guestB = await createGuest("B");
  assert.notEqual(guestA.id, guestB.id, "Guest A and Guest B must have different Auth user ids");
  assert.notEqual(guestA.claims.sub, guestB.claims.sub, "Guest A and Guest B JWT subjects must differ");
  assert.notEqual(guestA.token, guestB.token, "Guest A and Guest B must have separate JWTs");

  const identityA = await provePostgresIdentity("A", guestA.token, guestA.id);
  const identityB = await provePostgresIdentity("B", guestB.token, guestB.id);
  assert.notEqual(identityA.uid, identityB.uid, "PostgreSQL must observe distinct guest identities");

  // Verify that Auth rejects both a tampered signature and a correctly signed expired local JWT.
  const tokenParts = guestA.token.split(".");
  const originalSignature = tokenParts[2];
  const forgedSignature = `${originalSignature.slice(0, -1)}${originalSignature.endsWith("a") ? "b" : "a"}`;
  const forgedToken = `${tokenParts[0]}.${tokenParts[1]}.${forgedSignature}`;
  const forgedResult = await guestA.client.auth.getUser(forgedToken);
  assert.ok(forgedResult.error, "Auth must reject a JWT with a tampered signature");

  const actualHeader = JSON.parse(Buffer.from(tokenParts[0], "base64url").toString("utf8")) as { alg?: string };
  assert.equal(actualHeader.alg, "HS256", "The local Auth test stack must expose the expected HS256 test signing mode");
  const expiredToken = makeExpiredLocalJwt(guestA.id, guestA.claims);
  const expiredResult = await guestA.client.auth.getUser(expiredToken);
  assert.ok(expiredResult.error, "Auth must reject a correctly signed but expired JWT");

  const projectFixtureA = await createProjectFixture(guestA.id, "A");
  const projectFixtureB = await createProjectFixture(guestB.id, "B");
  const studyFixtureA = await createStudyFixture(guestA.id, projectFixtureA, "A");
  const studyFixtureB = await createStudyFixture(guestB.id, projectFixtureB, "B");

  const projectInsertA = await attemptGuestInsert(guestA.client, "research_projects",
    { title: `anonymous-guest-a-${randomUUID()}`, user_id: guestA.id }, "Guest A INSERT research_projects");
  const projectInsertB = await attemptGuestInsert(guestB.client, "research_projects",
    { title: `anonymous-guest-b-${randomUUID()}`, user_id: guestB.id }, "Guest B INSERT research_projects");
  const studyInsertA = await attemptGuestInsert(guestA.client, "saved_studies",
    { title: `anonymous-guest-a-${randomUUID()}`, user_id: guestA.id, project_id: projectFixtureA, pmid: `anonymous-a-${randomUUID()}` },
    "Guest A INSERT saved_studies");
  const studyInsertB = await attemptGuestInsert(guestB.client, "saved_studies",
    { title: `anonymous-guest-b-${randomUUID()}`, user_id: guestB.id, project_id: projectFixtureB, pmid: `anonymous-b-${randomUUID()}` },
    "Guest B INSERT saved_studies");

  const [projectsA, projectsB, studiesA, studiesB] = await Promise.all([
    readRows(guestA.client, "research_projects", "Guest A"),
    readRows(guestB.client, "research_projects", "Guest B"),
    readRows(guestA.client, "saved_studies", "Guest A"),
    readRows(guestB.client, "saved_studies", "Guest B"),
  ]);
  for (const row of projectsA.rows) assert.equal(row.user_id, guestA.id, "Guest A must not SELECT another owner's project");
  for (const row of projectsB.rows) assert.equal(row.user_id, guestB.id, "Guest B must not SELECT another owner's project");
  for (const row of studiesA.rows) assert.equal(row.user_id, guestA.id, "Guest A must not SELECT another owner's saved study");
  for (const row of studiesB.rows) assert.equal(row.user_id, guestB.id, "Guest B must not SELECT another owner's saved study");
  assert.ok(!projectsA.rows.some((row) => row.id === projectFixtureB));
  assert.ok(!projectsB.rows.some((row) => row.id === projectFixtureA));
  assert.ok(!studiesA.rows.some((row) => row.id === studyFixtureB));
  assert.ok(!studiesB.rows.some((row) => row.id === studyFixtureA));

  console.log("PASS: two independent signInAnonymously() users received real verified local Auth JWTs.");
  console.log("PASS: JWT claims verified (issuer, sub, aud, role, is_anonymous, iat, exp); forged-signature and expired-token rejection passed.");
  console.log("PASS: PostgreSQL auth.uid() and auth.jwt() matched each anonymous JWT identity.");
  console.log(`OBSERVED: research_projects SELECT A=${projectsA.status}, B=${projectsB.status}; INSERT A=${projectInsertA}, B=${projectInsertB}.`);
  console.log(`OBSERVED: saved_studies SELECT A=${studiesA.status}, B=${studiesB.status}; INSERT A=${studyInsertA}, B=${studyInsertB}.`);
  console.log("PASS: no cross-guest row visibility was observed in either table.");
} finally {
  await cleanup();
}
