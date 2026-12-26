import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const MAX_ARCHIVE = 100 * 1024 * 1024;
const MAX_METADATA = 2 * 1024 * 1024;
const ALLOWED_HOSTS = new Set(["registry.npmjs.org", "europe-west1-npm.pkg.dev", "storage.googleapis.com"]);
const targets = [
  // Vite 8's bundled Rolldown and the independently resolved Nitro Rolldown.
  { name: "vite", version: "8.3.7", key: "vite" },
  { name: "rolldown", version: "1.2.19", key: "vite/rolldown" },
  { name: "rolldown", version: "1.2.1", key: "rolldown" },
  { name: "nitro", version: "3.0.260603-beta", key: "nitro" },
  // Both Rolldown dependency subtrees plus the React Vite plugin's own utility.
  { name: "@oxc-project/types", version: "0.156.0", key: "vite/rolldown/@oxc-project/types" },
  { name: "@oxc-project/types", version: "0.142.0", key: "rolldown/@oxc-project/types" },
  { name: "@rolldown/pluginutils", version: "1.0.1", key: "vite/rolldown/@rolldown/pluginutils" },
  { name: "@rolldown/pluginutils", version: "1.0.1", key: "rolldown/@rolldown/pluginutils" },
  { name: "@rolldown/pluginutils", version: "1.0.0-rc.3", key: "@rolldown/pluginutils" },
  // Linux x64 glibc is the actual ubuntu-24.04 CI runtime platform.
  { name: "@rolldown/binding-linux-x64-gnu", version: "1.2.19", key: "vite/rolldown/@rolldown/binding-linux-x64-gnu" },
  { name: "@rolldown/binding-linux-x64-gnu", version: "1.2.1", key: "@rolldown/binding-linux-x64-gnu" },
  { name: "@lovable.dev/vite-tanstack-config", version: "2.27.1", key: "@lovable.dev/vite-tanstack-config" }
];
const out = process.env.OUTPUT_DIR || "verification-output";
const report = {
  repository: process.env.REPOSITORY, branch: process.env.BRANCH,
  base_sha: process.env.BASE_SHA, workflow_sha: process.env.WORKFLOW_SHA,
  workflow_run_id: process.env.RUN_ID, workflow_run_attempt: process.env.RUN_ATTEMPT,
  checked_at_utc: new Date().toISOString(),
  scripts_executed: false, install_executed: false, deploy_executed: false,
  packages: []
};

function lockTuple(text, target) {
  // Bun lockfiles repeat dependency keys in workspace manifests and package
  // records. Resolve targets only inside the top-level packages section.
  const marker = '"packages": {';
  const sectionStart = text.indexOf(marker);
  if (sectionStart < 0) throw Error("LOCK_PACKAGES_SECTION_MISSING");
  const packageSection = text.slice(sectionStart + marker.length);
  const prefix = '"' + target.key + '":';
  const matches = packageSection.split(/\r?\n/).filter(line => line.trimStart().startsWith(prefix));
  if (matches.length !== 1) throw Error("LOCK_ENTRY_COUNT_" + matches.length);
  const tuple = JSON.parse(matches[0].trim().slice(prefix.length).trim().replace(/,$/, ""));
  if (!Array.isArray(tuple) || tuple.length < 4) throw Error("LOCK_TUPLE_INVALID");
  const identity = String(tuple[0] || "");
  const suffix = "@" + target.version;
  if (!identity.endsWith(suffix) || identity.slice(0, -suffix.length) !== target.name) throw Error("LOCK_IDENTITY_MISMATCH");
  const integrity = String(tuple[3] || "");
  if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(integrity) || Buffer.from(integrity.slice(7), "base64").length !== 64) throw Error("LOCK_INTEGRITY_INVALID");
  return { tarball: String(tuple[1] || ""), integrity };
}

function safeUrl(raw) {
  const u = new URL(raw);
  if (u.protocol !== "https:" || !ALLOWED_HOSTS.has(u.hostname) || u.username || u.password) throw Error("URL_NOT_ALLOWLISTED");
  if (u.hostname === "europe-west1-npm.pkg.dev" && !u.pathname.startsWith("/lovable-core-prod/sandbox-npm-cache/")) throw Error("ARTIFACT_REGISTRY_PATH_NOT_ALLOWLISTED");
  // Artifact Registry may redirect an approved tarball to Google's signed
  // artifact-download object. Permit only this host and its download prefix.
  if (u.hostname === "storage.googleapis.com" && !u.pathname.startsWith("/artifacts-downloads/")) throw Error("ARTIFACT_STORAGE_PATH_NOT_ALLOWLISTED");
  return u;
}

async function getBytes(raw, limit) {
  let url = safeUrl(raw);
  for (let n = 0; n <= 3; n++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let res;
    try {
      res = await fetch(url, { redirect: "manual", signal: controller.signal, headers: { accept: "application/json, application/octet-stream" } });
    } finally { clearTimeout(timer); }
    if ([301,302,303,307,308].includes(res.status)) {
      const loc = res.headers.get("location");
      if (!loc || n === 3) throw Error("REDIRECT_LIMIT");
      url = safeUrl(new URL(loc, url).toString());
      continue;
    }
    if (res.status !== 200) return { status: res.status, bytes: null, url: url.toString() };
    const declared = Number(res.headers.get("content-length") || 0);
    if (declared > limit) throw Error("RESPONSE_TOO_LARGE");
    const reader = res.body.getReader(), chunks = [];
    let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) { await reader.cancel(); throw Error("RESPONSE_TOO_LARGE"); }
      chunks.push(Buffer.from(part.value));
    }
    return { status: 200, bytes: Buffer.concat(chunks, size), url: url.toString() };
  }
  throw Error("REDIRECT_LIMIT");
}

async function inspect(target, lockText, temp) {
  const p = { name: target.name, version: target.version, registry_metadata_status: "NOT_REQUESTED",
    lock_integrity: null, registry_integrity: null, computed_integrity: null,
    tarball_source: null, archive_size_bytes: null, package_json_identity: null,
    status: "NOT_VERIFIED", notes: [] };
  try {
    const locked = lockTuple(lockText, target);
    p.lock_integrity = locked.integrity;
    const metadataUrl = "https://registry.npmjs.org/" + target.name.replace("/", "%2f") + "/" + target.version;
    const metaRes = await getBytes(metadataUrl, MAX_METADATA);
    let meta = null;
    if (metaRes.status === 200) {
      meta = JSON.parse(metaRes.bytes.toString("utf8"));
      if (meta.name !== target.name || meta.version !== target.version) {
        p.status = "IDENTITY_MISMATCH"; p.notes.push("Registry metadata identity mismatch."); return p;
      }
      p.registry_metadata_status = "AVAILABLE";
      p.registry_integrity = meta.dist && meta.dist.integrity || null;
    } else {
      p.registry_metadata_status = "HTTP_" + metaRes.status;
      p.notes.push("Public npm metadata unavailable; no credentials or auth fallback used.");
    }
    const tarball = locked.tarball || (meta && meta.dist && meta.dist.tarball) || "";
    if (!tarball) { p.notes.push("No public tarball URL available."); return p; }
    const url = safeUrl(tarball);
    p.tarball_source = url.toString();
    const archiveRes = await getBytes(url.toString(), MAX_ARCHIVE);
    if (archiveRes.status !== 200 || !archiveRes.bytes) {
      p.status = archiveRes.status === 401 || archiveRes.status === 403 ? "NOT_VERIFIED_AUTH_REQUIRED" : "NOT_VERIFIED_ARCHIVE_HTTP_" + archiveRes.status;
      p.notes.push("Archive download did not return HTTP 200."); return p;
    }
    const archive = archiveRes.bytes;
    p.archive_size_bytes = archive.length;
    const digest = crypto.createHash("sha512").update(archive).digest();
    p.computed_integrity = "sha512-" + digest.toString("base64");
    if (!digest.equals(Buffer.from(locked.integrity.slice(7), "base64"))) {
      p.status = "LOCK_MISMATCH"; p.notes.push("Computed SHA-512 differs from bun.lock."); return p;
    }
    if (p.registry_integrity) {
      if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(p.registry_integrity)) {
        p.status = "REGISTRY_MISMATCH"; p.notes.push("Registry integrity format invalid."); return p;
      }
      const rd = Buffer.from(p.registry_integrity.slice(7), "base64");
      if (rd.length !== 64 || !digest.equals(rd)) {
        p.status = "REGISTRY_MISMATCH"; p.notes.push("Computed digest differs from Registry dist.integrity."); return p;
      }
    }
    const file = path.join(temp, "archive-" + report.packages.length + ".tgz");
    await fs.writeFile(file, archive, { flag: "wx", mode: 0o600 });
    const list = execFileSync("tar", ["-tzf", file], { encoding: "utf8", timeout: 10000, maxBuffer: 2 * 1024 * 1024 }).split("\n").filter(Boolean);
    if (list.filter(x => x === "package/package.json").length !== 1) {
      p.status = "INVALID_ARCHIVE"; p.notes.push("Expected one package/package.json member."); return p;
    }
    const raw = execFileSync("tar", ["-xOzf", file, "package/package.json"], {
      encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024
    });
    const pkg = JSON.parse(raw);
    p.package_json_identity = { name: pkg.name, version: pkg.version };
    if (pkg.name !== target.name || pkg.version !== target.version) {
      p.status = "IDENTITY_MISMATCH"; p.notes.push("Archive package.json identity mismatch."); return p;
    }
    p.status = p.registry_integrity ? "VERIFIED" : "VERIFIED_LOCK_ONLY";
    if (!p.registry_integrity) p.notes.push("Lock digest and archive identity matched; Registry dist.integrity unavailable.");
    return p;
  } catch (e) {
    p.status = "NOT_VERIFIED"; p.notes.push(String(e && e.message || e).slice(0, 500)); return p;
  }
}

async function main() {
  const lock = await fs.readFile(process.env.LOCK_FILE, "utf8");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "archive-verification-"));
  try {
    for (const t of targets) report.packages.push(await inspect(t, lock, temp));
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
  const lines = ["Read-Only Archive Verification", "Repository: " + report.repository,
    "Branch: " + report.branch, "Base SHA: " + report.base_sha,
    "Workflow SHA: " + report.workflow_sha, "Run ID: " + report.workflow_run_id,
    "Checked: " + report.checked_at_utc, "Scripts/install/deploy executed: false", ""];
  for (const p of report.packages) {
    lines.push(p.name + "@" + p.version + ": " + p.status,
      "  Lock: " + (p.lock_integrity || "unavailable"),
      "  Registry: " + (p.registry_integrity || "unavailable"),
      "  Computed: " + (p.computed_integrity || "unavailable"),
      "  Tarball: " + (p.tarball_source || "unavailable"));
    for (const n of p.notes) lines.push("  Note: " + n);
    lines.push("");
  }
  await fs.writeFile(path.join(out, "report.txt"), lines.join("\n") + "\n");
  if (report.packages.some(p => p.status !== "VERIFIED")) process.exitCode = 1;
}
main().catch(async e => {
  report.fatal_error = String(e && e.stack || e).slice(0, 2000);
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
  await fs.writeFile(path.join(out, "report.txt"), "FATAL VERIFICATION ERROR\n" + report.fatal_error + "\n");
  process.exitCode = 1;
});
