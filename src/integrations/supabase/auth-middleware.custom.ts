import { createMiddleware } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { createClient } from '@supabase/supabase-js'
import type { Database } from './types'

function authFailure(message: string, statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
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
    throw authFailure(
      "Authentication could not be verified. Please try again.",
      providerStatus === 401 || providerStatus === 403 ? 401 : 503,
    );
  }

  const claims = data?.claims;
  if (!claims?.sub || claims.role !== "authenticated") throw authFailure("Unauthorized.", 401);
  return { supabase, userId: claims.sub, claims };
}

export const requireSupabaseAuth = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    const request = getRequest();
    if (!request?.headers) throw authFailure("Unauthorized.", 401);
    return next({ context: await verifySupabaseRequest(request) });
  },
);
