# Omni-Code — Models Hub Specification (`omni-code-app`)

Single reference for the Quick Switcher, Models Hub, Role Priority & Fallback Chains, and the 5-stop Usage Level Slider.

## Build Phases
- **(a) Quick Switcher** — Custom keyboard-accessible popover (`ArrowUp`/`ArrowDown`/`Enter`/`Esc`, type-to-search, `Ctrl+K M` chord) replacing native `<select>` in Top Bar and Prompt Box, plus `Models` sidebar route. *(Active)*
- **(b) Models Hub Page** — Search, filters (provider, capability, status, type), sort, Cards/Table toggle, favorite stars, inline `Test`, `Sync models`, `Show unavailable` toggle, `Add provider` link, windowed list for 2000+ models. *(Active)*
- **(c) Roles, Priority & Fallback** — Queued after approval.
- **(d) Usage Level Slider & Meter** — Queued after (c).

## Role-to-Task Mapping (Phase c)
| Role | Used For | Auto-Assign Preference |
| --- | --- | --- |
| `chat` | General Q&A and Home conversations | Chat-capable, Available |
| `agent` | Multi-step Omni Agent turns with tools | Tool-calling capable, Available |
| `planning` | Generating task plans before acting | Reasoning-capable, strong context |
| `reasoning` | Code review and architecture analysis | Reasoning-capable |
| `edit` | Applying targeted edits / diffs | Fast, instruction-tuned chat |
| `autocomplete` | Inline completion *(hidden until inline completion ships)* | Small & fast |
| `summarize` | Chat titles and history summaries | Small, fast, low cost |
| `vision` | Prompts with image attachments | Vision-capable |

## Usage Level Slider Mapping Table (Phase d)
| Stop | Relative Cost / Speed | Max Agent Steps | Context Budget | Max Output Tokens | Retries (Transient) | OpenAI `reasoning_effort` | Anthropic `thinking.budget_tokens` | Pre-Planning Pass |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Low** | ~0.5x | 6 | 8,192 | 1,024 | 0 | `low` | *(off)* | No |
| **Medium** *(default)* | ~1x | 12 | 24,576 | 2,048 | 1 | `medium` | 2,048 | No |
| **High** | ~2x | 20 | 49,152 | 4,096 | 1 | `high` | 4,096 | No |
| **Higher** | ~3x | 30 | 98,304 | 8,192 | 2 | `high` | 8,192 | Yes |
| **Max** | ~4x+ | 50 | 131,072 | 16,384 | 2 | `high` | 16,384 | Yes |

Provider-specific parameters are sent **only** when the model's capability flags confirm support; otherwise Omni-Code applies app-side limits only and displays `"Reasoning effort is not supported by this model; app limits applied."`.

## Data Model (SQLite behind `Database` interface)
- **Existing `providers` table:** stores provider metadata, `models_json`, DPAPI-encrypted `encrypted_key`, `last_status`, `last_error`, `last_tested_at`.
- **Existing `settings` table:** stores `models.favorites` (JSON array of `providerId::modelId`), `models.recent` (MRU array).
- **Planned Phase (c):** `role_assignments (role TEXT, provider_id TEXT, model_id TEXT, position INTEGER, source TEXT, PRIMARY KEY (role, provider_id, model_id))`.
- **Planned Phase (d):** `usage_events (id TEXT PRIMARY KEY, session_id TEXT, provider_id TEXT, model_id TEXT, tokens_in INTEGER, tokens_out INTEGER, estimated_cost REAL, created_at INTEGER)`.
- **Security:** No API keys ever enter the renderer, SQLite plaintext, logs, or exports.
