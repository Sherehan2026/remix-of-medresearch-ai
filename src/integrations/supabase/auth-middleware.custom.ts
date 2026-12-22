import { createMiddleware } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { createClient } from '@supabase/supabase-js'
import type { Database } from './types'

function authFailure(message: string, statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

function hasExpiredJwtClaim(token: string): boolean {
  try {
    const payload = token.split(".")[1];
    if (!payload) return false;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof claims.exp === "number" && Number.isFinite(claims.exp)
      && claims.exp <= Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function isRejectedCredentialError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown; message?: unknown };
  const name = typeof candidate.name === "string" ? candidate.name : "";
  const code = typeof candidate.code === "string" ? candidate.code.toLowerCase() : "";
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return name === "AuthInvalidJwtError"
    || name === "JWTExpired"
    || ["bad_jwt", "jwt_expired", "invalid_token"].includes(code)
    || /\b(jwt|token)\b.*\b(expired|invalid|malformed)\b|\b(expired|invalid|malformed)\b.*\b(jwt|token)\b/i.test(message);
}

/** Shared production verifier, also exercised against isolated local Supabase in CI. */
export async function verifySupabaseRequest(request: Request) {
  const supabaseUrl = process.env['SUPABASE_URL'];
  const publishableKey = process.env['SUPABASE_PUBLISHABLE_KEY'];

  if (!supabaseUrl || !publishableKey) {
    console.error("[Supabase] Server authentication configuration is incomplete.");
    throw authFailure("Authentication service is not configured.", 503);
  }

  const authHeader = request.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) throw authFailure("Unauthorized.", 401);
  const token = authHeader.slice('Bearer '.length);
  if (!token || token.split('.').length !== 3) throw authFailure("Unauthorized.", 401);

  const supabase = createClient<Database>(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.auth.getClaims(token);
  if (error) {
    const providerStatus = typeof error.status === "number" ? error.status : 503;
    // An expired exp claim is never accepted; even if Auth omits an HTTP
    // status or error code, classify this credential as expired (401).
    const rejectedCredential = providerStatus === 401 || providerStatus === 403
      || isRejectedCredentialError(error) || hasExpiredJwtClaim(token);
    throw authFailure(
      rejectedCredential ? "Unauthorized." : "Authentication could not be verified. Please try again.",
      rejectedCredential ? 401 : 503,
    );
  }

  const claims = data?.claims;
  if (!claims?.sub || claims.role !== "authenticated" || claims.is_anonymous !== false) throw authFailure("Unauthorized.", 401);
  return { supabase, userId: claims.sub, claims };
}

export const requireSupabaseAuth = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    const request = getRequest();
    if (!request?.headers) throw authFailure("Unauthorized.", 401);
    return next({ context: await verifySupabaseRequest(request) });
  },
);
