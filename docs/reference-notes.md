# Omni-Code v2 — Engine Reference Notes

Written prior to implementing `src/engine`.

## Core Design Decisions
1. **Clean-room TypeScript Engine (`src/engine`)**
   - Zero Python, zero Hermes runtime, zero per-message process spawning.
   - Implements `AgentEngine` with `runTurn()`, `cancel()`, and typed events:
     `turn:start`, `stream:delta`, `tool:start`, `tool:result`, `turn:end`.
   - Uses `AbortController` for immediate cancellation of in-flight HTTP streams and running tools.
   - Retry policy: retry **once** on transient errors only (network errors, HTTP 429, HTTP 5xx). Never retry on HTTP 400 (or 401/403/404) or user-initiated aborts.

2. **Slim Prompt & Tool Schemas (< 2k tokens)**
   - Concise system prompt (~200–350 tokens) focused on tool use, workspace boundaries, and brevity.
   - Six core tools with minimal JSON schemas:
     `read_file`, `write_file`, `edit_file`, `list_files`, `search_files`, `run_command`.

3. **Workspace Path & Security Boundaries**
   - Every file path is resolved against `workspaceRoot` using `path.resolve` + `fs.realpathSync` (for existing paths or nearest existing parent for new files).
   - Reject any path traversal (`..`), drive-letter escapes, or symlink escapes outside `workspaceRoot`.
   - Secret redaction utility scrubs API keys / Bearer tokens / `sk-...` / `nvapi-...` / `gsk_...` patterns from logs, tool results, and persisted chat history.

4. **OpenAI-Compatible Streaming Client**
   - Uses native `fetch` with SSE (`text/event-stream`) parsing for `/v1/chat/completions`, supporting OpenAI, OpenRouter, NVIDIA, Groq, Ollama, LM Studio, and custom endpoints (plus Anthropic adapter or OpenAI-compatible shim).
   - Accumulates streamed `tool_calls` deltas by index before executing tools and feeding `role: "tool"` messages back into the loop up to `maxSteps`.
