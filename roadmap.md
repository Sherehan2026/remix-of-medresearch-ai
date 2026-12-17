# Beta readiness tracker

This tracker separates repository implementation from deployed-environment verification.
A checked implementation item means the code and its relevant automated tests are present on the current audit branch; it does **not** mean the feature has passed a deployed browser test or is production-ready.

## PICO refinement and research planning
- [x] Secure AI Gateway refinement with input/output safeguards.
- [x] Planner draft input and clearly labeled suggestions.
- [ ] Re-run the complete planner flow against the deployed beta environment on desktop and mobile.

## AI evidence analysis
- [x] Source-grounded analysis path for 2–4 saved studies, with server-side authentication and PubMed re-fetch before AI processing.
- [x] Claim/quotation safeguards that fail closed on unsupported limitations, disagreement claims, and ungrounded implications.
- [x] Automated tests for server access, source validation, and interpretation safeguards.
- [ ] Verify real saved-study analysis end-to-end against the deployed environment; confirm displayed excerpts and bibliographic links.

## Research-grade comparison and statistical workbench
- [x] Study characteristics and source-attribution display, including explicit unresolved-identity and metadata-conflict handling.
- [x] Manual numerical data entry/import, import conflict protection, and compatibility/eligibility checks.
- [x] Tested inverse-variance fixed/random-effects pooling, heterogeneity, study weights, confidence intervals, and forest plot.
- [x] Explicit limits for unsupported dependent/multi-arm designs and abstract-only numerical evidence.
- [ ] Independently validate statistical calculations against trusted reference examples and document the accepted methods/assumptions.
- [ ] Verify the complete compare-to-analysis workflow on deployed desktop and mobile clients.

## Saved references
- [x] Save/unsave controls and status on each search result card.
- [x] Authenticated saved-reference handling, reload persistence path, and Vancouver/RIS/BibTeX export safeguards covered by code and automated tests.
- [ ] Verify save, reload, remove, and export on the deployed beta with more than one source type and separate test accounts.

## Search and source operations
- [x] Multi-provider search with per-provider status, partial/unavailable disclosures, record diagnostics, bounded result window, and non-ranking disclosure.
- [x] Automated coverage for core search, pagination, cancellation/retry, provider partial responses, and identity handling.
- [x] Initial approved live-provider smoke check passed 4/4 on PR merge snapshot `c30c518`; repeat against the latest audit-branch head and verify end-to-end in-app provider behavior remain open.
- [ ] Confirm current provider availability and source status in the deployed environment.

## Release gates — still open
- [ ] Confirm required Cloudflare runtime variables and bindings without exposing server-only secrets.
- [ ] Confirm intended Supabase migrations are applied to the deployed project.
- [ ] Verify RLS with two separate authenticated test users.
- [ ] Verify signup, email confirmation, sign-in, password reset, and sign-out on the deployed domain.
- [ ] Confirm no server-only secret appears in client build assets or browser network responses.
- [ ] Complete desktop and mobile browser acceptance testing.
- [ ] Complete the agreed research-content and religious-policy review before any public launch.

## Scope and interpretation
- This is a beta readiness checklist, not a claim of production readiness.
- Repository tests and CI do not establish live provider availability, deployment configuration, applied database migrations, or real-user acceptance.
- Do not merge PR #31 or deploy this audit branch without explicit approval.
