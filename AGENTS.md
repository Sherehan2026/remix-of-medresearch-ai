<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep PICO validation in a browser-safe module and AI calls in server-only helpers invoked by POST server functions, so prompts and credentials never enter the browser.
- Persist AI access blocks in a service-role-only table and check them before each AI call; credit/provider blocks span both features while configuration/resource blocks stay feature-specific, preventing denied paid work across reloads without storing drafts or studies.
- Keep generated planning suggestions separate from editable outlines until users explicitly adopt them, preserving authorship and original drafts.
- Keep evidence validation browser-safe and evidence model calls in a separate server-only helper invoked by a POST server function; this preserves the PICO contract and keeps prompts and credentials off the client.
- Validate evidence output against selected-record verbatim excerpts and source PMIDs before display; separate extractive study details from AI interpretation and invalidate results when the selection changes to prevent misattribution.
- Keep verified numerical extraction in separate browser storage from the PubMed library; never feed abstract-derived AI values directly into statistical pooling, so manual corrections cannot alter original records.
- Calculate supported independent-group meta-analysis locally with auditable inverse-variance formulas and jStat distributions; require source verification and compatibility checks, and invalidate results after input/model changes to prevent stale or unsupported pooling.
