# dsh-floating-reply

Pin one assistant reply, or one question and its answer, into a scrollable floating window inside the conversation.

## Usage

- Click the pushpin button next to an assistant reply copy action to pin that reply as **悬浮回复**.
- Click the pushpin below a user question bubble to pin that question and its corresponding answer as **悬浮问答**.
- The window title follows the pinned content: **悬浮回复** for a reply only, **悬浮问答** for a question with its answer.
- A pinned question renders as a right-aligned user bubble similar to the conversation; its answer renders below without a bubble.
- Headings, lists, inline code, bold/italic text, and fenced code blocks use minimal Markdown rendering.
- Hold the window title to drag it; the position is remembered relative to the conversation content and survives DSH restarts.
- Use the title-bar chevron to collapse or expand the window; the collapsed state is persisted.
- Use the copy button in the title bar to copy the pinned content.
- Type `/floating` in the composer; the slash menu labels it **悬浮内容**, and it inserts the pinned content as a quote reference.
- The composer pin shortcut toggles a rich reference chip; it emits a tool-call reference to `floating_reply_get` instead of pasting the full content. It never replaces other draft text; clicking it again removes only that chip.
- Click the same pushpin again or the window close button to unpin it.
- Each session keeps its own pinned content in localStorage.

## Client capability

The plugin provides `ctx.floatingReply` to other client plugins:

- `get(sessionId)` returns the pinned content (question + answer for Q&A, otherwise the reply).
- `entry(sessionId)` returns the stored entry, including `question` when present.
- `snapshot()` and `subscribe(listener)` expose the pinned-content store.

## Model tool

The Host half registers the model-callable tool `floating_reply_get` with one required argument, `sessionId`. It returns the pinned reply or question-and-answer content for that session. The browser syncs the pinned store to the Host route `/floating-reply/api/state`.
