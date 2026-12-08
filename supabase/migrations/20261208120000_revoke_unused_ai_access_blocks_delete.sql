-- The AI access-block circuit breaker only reads and upserts rows.
-- Keep the service role on least privilege and align fresh deployments
-- with the currently verified production grants.
revoke delete on table public.ai_access_blocks from service_role;
