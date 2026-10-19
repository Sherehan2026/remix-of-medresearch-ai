CREATE TABLE public.ai_access_blocks (
  feature text PRIMARY KEY,
  status integer NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.ai_access_blocks TO service_role;
ALTER TABLE public.ai_access_blocks ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.ai_access_blocks IS 'Server-only persistent AI access denial circuit breaker; contains no draft questions or patient data.';