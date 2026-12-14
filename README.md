# MedResearch AI

MedResearch AI is a research-support application for clinicians, medical students, and researchers across medical specialties.

It is designed to help users discover source-linked scholarly records, organize references, compare study information, and plan research questions. It is not an automated paper-writing service and must not fabricate publications, citations, statistics, or evidence.

## Current application areas

- **Search Studies:** searches scholarly records using PubMed, Europe PMC, OpenAlex, and Crossref integrations. Availability is reported per source at runtime; an integration in the code does not guarantee that an external provider is currently reachable.
- **Compare Evidence:** compares selected saved records and offers cautious AI-assisted extraction with source-quote validation. AI interpretation is explicitly distinguished from published evidence.
- **Research Planner:** supports PICO question development and research-project organization.
- **Saved References:** stores references for authenticated users and supports Vancouver copy, RIS export, and BibTeX export.

## Research integrity

- Every publication must remain traceable to its originating source.
- Preserve stable identifiers such as PMID, PMCID, and DOI.
- Never invent missing metadata, sample sizes, findings, or citations.
- Abstract-based extraction is not full-text appraisal.
- Statistical pooling requires independently checked, compatible numerical data; it must not be inferred from abstracts or AI summaries.
- Planning suggestions and AI interpretations are not published evidence or clinical advice.

## Technology

- React 19, TypeScript, Vite, and TanStack Start
- Supabase Auth and Postgres with row-level security
- Vitest and Testing Library
- Scholarly metadata/search integrations: PubMed E-utilities, Europe PMC, OpenAlex, and Crossref

## Environment configuration

Server-side functions require the following server environment variables:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` — server only; never expose this value to browser code.
- `LOVABLE_API_KEY` — required only for the Lovable AI gateway features.

The browser Supabase client uses the public project URL and publishable/anon key configured for the client build. Never put a service-role key in a `VITE_*` variable or any client-exposed setting.

A successful build does not prove that production environment variables, Supabase migrations, authentication redirects, database policies, or external search providers are configured correctly. Verify those separately in the deployed environment.

## Local development

Use the lockfile and Bun version expected by CI:

```sh
bun install --frozen-lockfile
bun run dev
```

## Validation

```sh
bun run build
bun run test
bun run lint
```

CI currently runs the build and test suite on Node.js 22 and 24. Lint is available as a separate script and should also be run during release checks.

## Deployment and release checklist

Before calling a release production-ready:

1. Confirm all required server and client environment variables are present in the deployment environment.
2. Confirm Supabase migrations have been applied to the intended project.
3. Verify RLS policies with two separate authenticated test users.
4. Test sign-up, email confirmation, sign-in, password reset, and sign-out on the deployed domain.
5. Test each external literature provider independently and verify the displayed source status.
6. Save, reload, remove, and export references for more than one source type.
7. Test the application on a mobile browser as well as desktop.
8. Confirm no server-only secret appears in built client assets or browser network responses.

