// Project-maintained authentication middleware. Keep custom security logic outside generated Supabase files.
import { createMiddleware } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { createClient } from '@supabase/supabase-js'
import type { Database } from './types'




function authFailure(message: string, statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith('sb_publishable_') || value.startsWith('sb_secret_');
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    // New Supabase API keys are opaque strings, not bearer JWTs.
    if (isNewSupabaseApiKey(supabaseKey) && headers.get('Authorization') === `Bearer ${supabaseKey}`) {
      headers.delete('Authorization');
    }

    headers.set('apikey', supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

export const requireSupabaseAuth = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    
    const SUPABASE_URL = process.env['SUPABASE_URL'];
    const SUPABASE_PUBLISHABLE_KEY = process.env['SUPABASE_PUBLISHABLE_KEY'];

    if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
      console.error("[Supabase] Server authentication configuration is incomplete.");
      throw authFailure("Authentication service is not configured.", 503);
    }
    
    const request = getRequest();

    if (!request?.headers) {
      throw authFailure("Unauthorized.", 401);
    }


    const authHeader = request.headers.get('authorization');

    if (!authHeader) {
      throw authFailure("Unauthorized.", 401);
    }

    if (!authHeader.startsWith('Bearer ')) {
      throw authFailure("Unauthorized.", 401);
    }

    const token = authHeader.replace('Bearer ', '');
    if (!token) {
      throw authFailure("Unauthorized.", 401);
    }

    if (token.split('.').length !== 3) {
      throw authFailure("Unauthorized.", 401);
    }

    const supabase = createClient<Database>(
      SUPABASE_URL!,
      SUPABASE_PUBLISHABLE_KEY!,
      {
        global: {
          fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY!),
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
        auth: {
          storage: undefined,
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );

    const { data, error } = await supabase.auth.getClaims(token);
    if (error) {
      const providerStatus = typeof error.status === "number" ? error.status : 503;
      throw authFailure("Authentication could not be verified. Please try again.", providerStatus === 401 || providerStatus === 403 ? 401 : 503);
    }
    if (!data?.claims) {
      throw authFailure("Unauthorized.", 401);
    }

    if (!data.claims.sub) {
      throw authFailure("Unauthorized.", 401);
    }

    return next({
      context: {
        supabase,
        userId: data.claims.sub,
        claims: data.claims,
      },
    });
  },
);
