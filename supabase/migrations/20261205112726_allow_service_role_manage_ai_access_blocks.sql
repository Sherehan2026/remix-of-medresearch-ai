-- Restrict administrative AI access-block management to the server service role.
create policy ai_access_blocks_service_role_manage
  on public.ai_access_blocks
  for all
  to service_role
  using (true)
  with check (true);
