-- The event trigger invokes this function internally; API roles do not need EXECUTE.
-- Keep the SECURITY DEFINER function inaccessible through the exposed public RPC surface.
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable()
FROM PUBLIC, anon, authenticated, service_role;
