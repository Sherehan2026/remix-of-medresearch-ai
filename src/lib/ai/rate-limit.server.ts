type RateLimitResult =
  | { ok: true }
  | { ok: false; status: 429; retryAfterSeconds: number; message: string }
  | { ok: false; status: 503; message: string };

export function isValidIpAddress(value: string): boolean {
  if (value.length > 45 || value.includes(",")) return false;

  const octets = value.split(".");
  if (octets.length === 4 && octets.every((part) => /^\d{1,3}$/.test(part))) {
    return octets.every((part) => Number(part) >= 0 && Number(part) <= 255);
  }

  if (!value.includes(":") || !/^[0-9a-fA-F:.]+$/.test(value)) return false;
  try {
    const parsed = new URL(`http://[${value}]/`);
    return parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]");
  } catch {
    return false;
  }
}

export async function hmacIdentifier(secret: string, ipAddress: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ipAddress));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Enforces a shared anonymous AI quota using the Cloudflare edge client-IP header.
 * Never falls back to user-controlled forwarding headers: if the trusted deployment
 * header or server secrets are unavailable, AI is denied rather than left unmetered.
 */
export async function consumeAnonymousAiRequestLimit(request: Request): Promise<RateLimitResult> {
  const secret = process.env["AI_RATE_LIMIT_SECRET"];
  const ipAddress = request.headers.get("cf-connecting-ip")?.trim();

  if (!secret || secret.length < 32 || !ipAddress || !isValidIpAddress(ipAddress)) {
    return {
      ok: false,
      status: 503,
      message: "AI usage protection is not configured. Please try again later.",
    };
  }

  try {
    const identifierHash = await hmacIdentifier(secret, ipAddress);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.rpc("consume_ai_request_limit", {
      p_identifier_hash: identifierHash,
    });

    if (error || !data || data.length !== 1 || typeof data[0]?.allowed !== "boolean") {
      if (error) console.error("AI rate-limit check failed", error.code);
      return {
        ok: false,
        status: 503,
        message: "AI usage protection is temporarily unavailable. Please try again later.",
      };
    }

    if (data[0].allowed) return { ok: true };

    const retryAfterSeconds = Math.max(1, Math.ceil(data[0].retry_after_seconds));
    return {
      ok: false,
      status: 429,
      retryAfterSeconds,
      message: "The anonymous AI usage limit has been reached. Please try again later.",
    };
  } catch (error) {
    console.error("AI rate-limit check could not complete", error);
    return {
      ok: false,
      status: 503,
      message: "AI usage protection is temporarily unavailable. Please try again later.",
    };
  }
}
