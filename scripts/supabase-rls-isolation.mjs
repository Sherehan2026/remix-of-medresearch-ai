import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

assert.ok(url, "SUPABASE_URL must be provided by the local Supabase CLI");
assert.ok(anonKey, "SUPABASE_ANON_KEY must be provided by the local Supabase CLI");
assert.ok(serviceRoleKey, "SUPABASE_SERVICE_ROLE_KEY must be provided by the local Supabase CLI");

const admin = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const makeUserClient = () =>
  createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

const createdUserIds = [];
const expectVisibleIds = (result, expectedIds, label) => {
  assert.ifError(result.error, label);
  const actualIds = (result.data ?? []).map((row) => row.id).sort();
  assert.deepEqual(actualIds, [...expectedIds].sort(), label);
};
const expectDenied = (result, label) => {
  assert.ok(result.error, `${label}: expected database authorization denial`);
  assert.equal(result.data, null, `${label}: denied write must not return data`);
};

async function createAuthenticatedTestUser(label) {
  const email = `rls-${label}-${randomUUID()}@example.test`;
  const password = `Rls-Test-${randomUUID()}-aA1!`;
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  assert.ifError(created.error, `create local test user ${label}`);
  assert.ok(created.data.user?.id, `local test user ${label} must have an id`);
  createdUserIds.push(created.data.user.id);

  const client = makeUserClient();
  const signedIn = await client.auth.signInWithPassword({ email, password });
  assert.ifError(signedIn.error, `sign in local test user ${label}`);
  assert.ok(signedIn.data.session?.access_token, `user ${label} must receive a JWT`);
  return { id: created.data.user.id, client };
}

async function insertProject(client, userId, title) {
  const result = await client
    .from("research_projects")
    .insert({ title, user_id: userId })
    .select("id")
    .single();
  assert.ifError(result.error, `insert own project: ${title}`);
  assert.ok(result.data?.id, `project ${title} must be created`);
  return result.data.id;
}

async function insertStudy(client, userId, projectId, title, pmid) {
  const result = await client
    .from("saved_studies")
    .insert({ title, user_id: userId, project_id: projectId, pmid })
    .select("id")
    .single();
  assert.ifError(result.error, `insert own study: ${title}`);
  assert.ok(result.data?.id, `study ${title} must be created`);
  return result.data.id;
}

try {
  const userA = await createAuthenticatedTestUser("a");
  const userB = await createAuthenticatedTestUser("b");

  const projectA = await insertProject(userA.client, userA.id, "RLS isolation project A");
  const projectB = await insertProject(userB.client, userB.id, "RLS isolation project B");
  const studyA = await insertStudy(
    userA.client,
    userA.id,
    projectA,
    "RLS isolation study A",
    `rls-a-${randomUUID()}`,
  );
  const studyB = await insertStudy(
    userB.client,
    userB.id,
    projectB,
    "RLS isolation study B",
    `rls-b-${randomUUID()}`,
  );

  // Each authenticated JWT sees only rows owned by its own auth.uid().
  expectVisibleIds(
    await userA.client.from("research_projects").select("id"),
    [projectA],
    "user A must list only project A",
  );
  expectVisibleIds(
    await userB.client.from("research_projects").select("id"),
    [projectB],
    "user B must list only project B",
  );
  expectVisibleIds(
    await userA.client.from("saved_studies").select("id"),
    [studyA],
    "user A must list only study A",
  );
  expectVisibleIds(
    await userB.client.from("saved_studies").select("id"),
    [studyB],
    "user B must list only study B",
  );

  // Direct identifier probing must not reveal another user's rows.
  expectVisibleIds(
    await userA.client.from("research_projects").select("id").eq("id", projectB),
    [],
    "user A must not read project B by id",
  );
  expectVisibleIds(
    await userB.client.from("saved_studies").select("id").eq("id", studyA),
    [],
    "user B must not read study A by id",
  );

  // Cross-account update/delete attempts must affect zero rows.
  const crossUpdate = await userA.client
    .from("research_projects")
    .update({ title: "unauthorized overwrite" })
    .eq("id", projectB)
    .select("id");
  assert.ifError(crossUpdate.error, "cross-account update query must be safely filtered");
  assert.deepEqual(crossUpdate.data, [], "user A must not update project B");

  const crossDelete = await userA.client
    .from("saved_studies")
    .delete()
    .eq("id", studyB)
    .select("id");
  assert.ifError(crossDelete.error, "cross-account delete query must be safely filtered");
  assert.deepEqual(crossDelete.data, [], "user A must not delete study B");

  // WITH CHECK must prevent both forged ownership and reassignment.
  expectDenied(
    await userA.client
      .from("research_projects")
      .insert({ title: "forged owner", user_id: userB.id })
      .select("id"),
    "user A cannot insert a project owned by user B",
  );
  expectDenied(
    await userA.client
      .from("research_projects")
      .update({ user_id: userB.id })
      .eq("id", projectA)
      .select("id"),
    "user A cannot transfer project A to user B",
  );

  // A saved study cannot be attached to another user's project.
  expectDenied(
    await userA.client
      .from("saved_studies")
      .insert({
        title: "cross-account project attachment",
        user_id: userA.id,
        project_id: projectB,
      })
      .select("id"),
    "user A cannot attach a study to project B",
  );

  // Confirm rejected cross-account mutations left the owner's rows unchanged.
  expectVisibleIds(
    await userB.client.from("research_projects").select("id"),
    [projectB],
    "project B must remain unchanged after user A attacks",
  );
  expectVisibleIds(
    await userB.client.from("saved_studies").select("id"),
    [studyB],
    "study B must remain unchanged after user A attacks",
  );

  // The authenticated owner retains normal update/delete functionality.
  const ownUpdate = await userA.client
    .from("saved_studies")
    .update({ notes: "owner update verified" })
    .eq("id", studyA)
    .select("id, notes")
    .single();
  assert.ifError(ownUpdate.error, "owner must be able to update own study");
  assert.equal(ownUpdate.data.notes, "owner update verified");

  const ownDelete = await userA.client
    .from("saved_studies")
    .delete()
    .eq("id", studyA)
    .select("id");
  assert.ifError(ownDelete.error, "owner must be able to delete own study");
  assert.deepEqual(ownDelete.data, [{ id: studyA }]);

  const anonymous = makeUserClient();

  // The administrative circuit-breaker table is restricted to service_role.
  const anonBlockRead = await anonymous.from("ai_access_blocks").select("feature");
  assert.ok(anonBlockRead.error, "anon must not read AI access blocks");
  const userBlockRead = await userA.client.from("ai_access_blocks").select("feature");
  assert.ok(userBlockRead.error, "authenticated users must not read AI access blocks");

  const blockUpsert = await admin.from("ai_access_blocks").upsert({
    feature: "pico",
    status: 403,
    message: "local RLS test",
  }).select("feature, status").single();
  assert.ifError(blockUpsert.error, "service role must manage AI access blocks");
  assert.equal(blockUpsert.data.status, 403);

  const blockUpdate = await admin.from("ai_access_blocks")
    .update({ status: 401 })
    .eq("feature", "pico")
    .select("feature, status")
    .single();
  assert.ifError(blockUpdate.error, "service role must update AI access blocks");
  assert.equal(blockUpdate.data.status, 401);

  const blockDelete = await admin.from("ai_access_blocks")
    .delete()
    .eq("feature", "pico")
    .select("feature");
  assert.ok(blockDelete.error, "service role must not have unused DELETE privilege");

  // Anonymous requests must not see authenticated users' research data.
  expectVisibleIds(
    await anonymous.from("research_projects").select("id"),
    [],
    "anonymous client must not read private projects",
  );
  expectVisibleIds(
    await anonymous.from("saved_studies").select("id"),
    [],
    "anonymous client must not read private studies",
  );

  console.log(
    "PASS: two real local Auth users received independent JWTs; owner-only SELECT/INSERT/UPDATE/DELETE, forged ownership, cross-project attachment, and anonymous isolation checks passed.",
  );
} finally {
  // All test identities are ephemeral and are removed from the local Auth instance.
  for (const userId of createdUserIds) {
    const removed = await admin.auth.admin.deleteUser(userId);
    if (removed.error) {
      console.error(`Failed to remove ephemeral local Auth user ${userId}: ${removed.error.message}`);
      process.exitCode = 1;
    }
  }
}
