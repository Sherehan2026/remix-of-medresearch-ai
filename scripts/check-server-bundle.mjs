import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(".output/server");
const patterns = [
  ["Supabase secret key", /\\bsb_secret_[A-Za-z0-9_-]{8,}/],
  ["OpenAI secret key", /\\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/],
  ["Google API key", /\\bAIza[0-9A-Za-z_-]{30,}/],
  ["credentialed PostgreSQL URL", /\\bpostgres(?:ql)?:\\/\\/[^/\\s:@]+:[^@\\s/]+@/i],
  ["embedded private key", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
];

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

function hasServiceRoleJwt(source) {
  const tokens = source.match(/\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\b/g) || [];
  for (const token of tokens) {
    try {
      const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
      if (payload.role === "service_role" || payload.role === "supabase_admin") return true;
    } catch {
      // Ignore non-JWT strings and malformed candidates.
    }
  }
  return false;
}

try {
  const info = await stat(root);
  if (!info.isDirectory()) throw new Error("not a directory");
} catch {
  console.error("FAIL: .output/server is missing; refusing to treat an absent SSR build as clean.");
  process.exit(1);
}

const files = await walk(root);
if (!files.length) {
  console.error("FAIL: no Nitro SSR server files found; refusing to report an empty scan as clean.");
  process.exit(1);
}

const findings = [];
for (const file of files) {
  const source = (await readFile(file)).toString("utf8");
  for (const [label, pattern] of patterns) {
    pattern.lastIndex = 0;
    if (pattern.test(source)) findings.push({ file: path.relative(process.cwd(), file), label });
  }
  if (hasServiceRoleJwt(source)) {
    findings.push({ file: path.relative(process.cwd(), file), label: "embedded Supabase service-role JWT" });
  }
}

if (findings.length) {
  for (const finding of findings) console.error(`FAIL: ${finding.label} in ${finding.file}`);
  process.exit(1);
}
console.log(`PASS: scanned ${files.length} files under .output/server; no configured embedded credential patterns or service-role JWTs found.`);
