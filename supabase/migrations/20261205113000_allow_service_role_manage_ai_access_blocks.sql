-- Keep administrative AI access-block configuration inaccessible to client roles.
-- The service_role grant in the original table migration remains the only client
-- application path; this explicit policy documents service-side RLS access.

create policy ai_access_blocks_service_role_manage
  on public.ai_access_blocks
  for all
  to service_role
  using (true)
  with check (true);
