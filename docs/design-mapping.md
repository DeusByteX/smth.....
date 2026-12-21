# Omni-Code — Design Mapping (`omni-code-app`)

Maps every region of the target mockup to its React component, build step, and **real** data source (no hardcoded demo data in production).

> **Note:** No mockup image was attached in the current message. Region names follow the explicit specification in the prompt; hex values in `tokens.css` can be re-sampled precisely once the image is attached.

| Region | Component (planned / active) | Build Step | Real Data Source | Empty State |
| --- | --- | --- | --- | --- |
| **Top Bar — Project selector** | `TopBar` → `ProjectSelector` | Step 1 (slot) / Step 2 (wired) | `window.omni.workspace.getCurrent()` + `openDialog()` | `No project open` |
| **Top Bar — Branch selector** | `TopBar` → `BranchSelector` | Step 1 (slot) / Step 2 (wired) | Main-process `git` CLI (`gitWorktree.ts`) | `No git repo` |
| **Top Bar — Agent status** | `TopBar` → `AgentStatusPill` | Step 1 (wired) | Engine `turn:start` / `turn:end` state | `Idle` |
| **Top Bar — Model selector** | `TopBar` → `ModelSelector` | Step 1 (slot) / Step 2 (wired) | `window.omni.providers.list()` | `Add model` |
| **Top Bar — Layout toggle** | `TopBar` → `LayoutToggle` | Step 1 (wired) | Local UI state (`Home/Chat` ↔ `Editor`) | Defaults to `Home/Chat` |
| **Top Bar — Effects toggle** | `TopBar` → `EffectsToggle` | Step 1 (wired) | `window.omni.app.getEffectsMode()` / `setEffectsMode()` (`full` / `calm`) | Defaults to `full` |
| **Top Bar — Window controls** | `TopBar` → `WindowControls` | Step 1 (wired) | `window.omni.window.minimize/maximize/close` | Standard `_ □ ×` |
| **Left Sidebar — Primary nav** | `LeftSidebar` → `NavList` | Step 1 (skeleton) / Step 2 (wired) | `New Chat (Ctrl+N)`, `Home`, `Projects`, `Integrations`, `Settings` | Always visible |
| **Left Sidebar — Recent chats** | `LeftSidebar` → `RecentChats` | Step 1 (skeleton) / Step 2 (wired) | `window.omni.chat.listSessions()` + local search filter | `No chats yet` |
| **Left Sidebar — Runtime card** | `LeftSidebar` → `RuntimeStatusCard` | Step 1 (skeleton) / Step 2 (wired) | `app.getInfo()` (`safeStorageAvailable`), workspace trust, engine state; mascot animated in `Full`, static in `Calm` | `Omni Agent ready` |
| **Center — Home view** | `HomeView` | Step 2 | User name from settings, `PromptBox` (Attach, Project, Model, options), quick-action chips | `Welcome` if no name set |
| **Center — Chat view** | `ChatView` | Step 3 | `window.omni.chat.getMessages()`, `onEvent()`, `update_plan` tool, checkpoints/undo, `run_command` approval card | Empty prompt-ready state |
| **Center — Editor view** | `EditorView` | Step 5 | Monaco editor, tabs, file explorer, `Ctrl+P` quick open, Monaco diff (`Accept`/`Reject` per file) | `Open a file or select a changed file` |
| **Right Panel — Project Status** | `RightPanel` → `ProjectStatus` | Step 4 | Progress ring + step list derived from `update_plan` tool calls | `No active plan` |
| **Right Panel — Changed Files** | `RightPanel` → `ChangedFiles` | Step 4 | Main-process `git status`/`diff` + staged edit tracker; click opens Monaco diff | `No changed files` |
| **Right Panel — Test Results** | `RightPanel` → `TestResults` | Step 4 | Parsed output of last test run executed via `run_command` | `No test run yet` |
| **Right Panel — Terminal** | `RightPanel` → `TerminalPane` | Step 4 | Real shell via `xterm.js` + `node-pty` IPC | Shell prompt when started |
| **Settings Modal — Providers** | `SettingsModal` | Step 2/3 | `window.omni.providers.*` (BYOK, encrypted with DPAPI) | `No providers configured` |

## Shared State Reducers (Step 3/4)
- `packages/engine/src/activityState.ts` — pure reducer turning `EngineEvent` stream into timeline, tool cards, plan steps, and counters (already covered by unit tests).
- `apps/desktop/src/renderer/state/` (to be added in Steps 3–4) — pure reducers for chat turn state, approval prompts, changed files, and test result summary, each with Vitest unit tests.
