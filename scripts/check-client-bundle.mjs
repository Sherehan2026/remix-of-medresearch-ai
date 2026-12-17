import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(".output/public/assets");
const patterns = [
  ["service-role environment variable", /\bSUPABASE_SERVICE_ROLE_KEY\b/i],
  ["service-role key environment variable", /\bSERVICE_ROLE_KEY\b/i],
  ["AI provider secret environment variable", /\b(?:LOVABLE|OPENAI|ANTHROPIC|GEMINI|GOOGLE)_API_KEY\b/i],
  ["database credential environment variable", /\bDATABASE_URL\b/i],
  ["Supabase secret key", /\bsb_secret_[A-Za-z0-9_-]{8,}/],
  ["OpenAI secret key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{30,}/],
  ["credentialed PostgreSQL URL", /\bpostgres(?:ql)?:\/\/[^/\s:@]+:[^@\s/]+@/i],
  ["server-only admin client symbol", /\bcreateSupabaseAdminClient\b/],
  ["server-only admin export symbol", /\bsupabaseAdmin\b/],
  ["server-only client module marker", /client\.server(?:\.[cm]?[jt]s)?/i],
  ["server AI credential header", /Lovable-API-Key/i],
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

try {
  const info = await stat(root);
  if (!info.isDirectory()) throw new Error("not a directory");
} catch {
  console.error("FAIL: .output/public/assets is missing; refusing to treat an absent build as clean.");
  process.exit(1);
}

const files = await walk(root);
if (!files.length) {
  console.error("FAIL: no browser assets found; refusing to report an empty scan as clean.");
  process.exit(1);
}

const findings = [];
for (const file of files) {
  const source = await readFile(file, "utf8");
  for (const [label, pattern] of patterns) {
    pattern.lastIndex = 0;
    if (pattern.test(source)) findings.push({ file: path.relative(process.cwd(), file), label });
  }
}
if (findings.length) {
  for (const finding of findings) console.error(`FAIL: ${finding.label} in ${finding.file}`);
  process.exit(1);
}
console.log(`PASS: scanned ${files.length} files under .output/public/assets; no configured server-secret patterns or server-only Supabase markers found.`);
