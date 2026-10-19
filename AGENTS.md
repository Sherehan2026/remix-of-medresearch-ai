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
- Persist AI access blocks in a service-role-only table and check them before each PICO call; this stops denied paid work across reloads without storing drafts.
- Keep generated planning suggestions separate from editable outlines until users explicitly adopt them, preserving authorship and original drafts.
