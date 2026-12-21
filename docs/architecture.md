# Omni-Code — Architecture (`omni-code-app`)

A fully custom, local-first Windows desktop AI coding IDE built on Electron + React + Vite + TypeScript. No VS Code workbench, no extension host, no hosted backend.

Branding: The embedded agent is **Omni Agent**. No third-party agent names appear anywhere in the UI.

## Process Model
- **Electron Main Process (`apps/desktop/src/main`)**:
  - Owns the **AgentEngine** (`@omni/engine`), **git CLI** (argument arrays + explicit timeouts, via `packages/engine/src/gitWorktree.ts`), **filesystem** (confined to workspace root / session worktree via `pathGuard.ts`), **terminal** (`node-pty`, wired in Step 4), **local database** (`node:sqlite` behind a swappable `Database` interface in WAL mode), and **secrets** (Electron `safeStorage` / Windows DPAPI — encrypted blobs only in SQLite, never sent to renderer or logs).
  - *Why main process*: Zero extra process-spawn/IPC latency, direct access to `safeStorage` and `node:sqlite`, single-source cancellation via `AbortController`. The engine remains free of Electron/UI imports in `packages/engine` so its tests run standalone.
- **Preload Bridge (`apps/desktop/src/preload`)**:
  - Exposes a single, narrow, typed `window.omni` API via `contextBridge.exposeInMainWorld`.
- **Renderer (`apps/desktop/src/renderer`)**:
  - Pure React + TypeScript UI with **zero Node access** (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP, no remote content loading).
  - CSS variables from a single file (`tokens.css`) — no UI framework fighting the custom aesthetic.
  - Every IPC handler validates shapes, string lengths, enums, and URLs (`http:` / `https:` only) in the main process before acting.

## Typed IPC Contract (`window.omni`)
- **App & Settings**
  - `app.getInfo()` → `{ version, safeStorageAvailable }`
  - `app.getEffectsMode()` → `'full' | 'calm'`
  - `app.setEffectsMode(mode)` → `'full' | 'calm'`
  - *(Planned Step 2)* `app.getUserName()` / `app.setUserName(name)`
- **Window Controls (frameless custom title bar)**
  - `window.minimize()`, `window.maximize()`, `window.isMaximized()`, `window.close()`, `window.onMaximizedChange(cb)`
- **Providers (BYOK, DPAPI encrypted)**
  - `providers.list()` → `ProviderConfig[]` *(never returns raw keys; only `hasKey: boolean`)*
  - `providers.save(input)` → `ProviderConfig`
  - `providers.delete(id)` → `void`
  - `providers.test(input)` → `{ ok, message, latencyMs }` *(secrets redacted)*
- **Workspace & Git**
  - `workspace.openDialog()` → `WorkspaceInfo | null`
  - `workspace.getCurrent()` → `WorkspaceInfo | null`
  - `workspace.trust(rootPath)` → `WorkspaceInfo`
  - *(Planned Steps 2–4)* `git.branches()`, `git.status()`, `git.diff(filePath)`, `fs.list()`, `fs.read()`, `fs.write()`, `terminal.create/write/resize/kill`
- **Chat & Engine**
  - `chat.listSessions()` → `SessionSummary[]`
  - `chat.getMessages(sessionId)` → `ChatMessage[]` *(secrets redacted)*
  - `chat.createSession(title?)` → `SessionSummary`
  - `chat.runTurn(req)` → `{ turnId }`
  - `chat.cancel()` → `void`
  - `chat.onEvent(cb)` → unsubscribe fn *(streams `turn:start`, `stream:delta`, `tool:start`, `tool:result`, `turn:end`)*
  - *(Planned Step 3)* `chat.undoTurn(turnId)`, `chat.approveCommand(reqId, decision)`

## Design Tokens (`apps/desktop/src/renderer/tokens.css`)
- **Direction:** Near-black green-tinted workbench with emerald accent, rounded cards (`12px`), hairline green-tinted borders, sparkle logo mark.
- **Note on exact image sampling:** No mockup image was attached to the turn when these tokens were initialized; the palette values in `tokens.css` are provisional emerald/green-black tokens ready to be updated once the reference screenshot is attached.
- **Effects Setting (`omni.effects.mode`):**
  - `full`: Soft emerald glow on primary prompt box & send button, animated glow wave behind greeting, animated mascot icon in runtime status card.
  - `calm`: Flat surfaces, zero glow, no wave animation, static mascot icon.
  - Both modes animate `transform` and `opacity` only and respect `@media (prefers-reduced-motion: reduce)`.

## What We Are Explicitly NOT Building
- VS Code workbench, extension host, VSIX loader, or extension marketplace
- Debugger / DAP UI
- Remote development (SSH, Dev Containers, Codespaces, tunnels)
- Cloud backend, hosted LLM proxy, accounts, or telemetry
- Hardcoded demo/mock data in production UI (empty states only when no real data exists)
