# Omni-Code — Settings Specification (`omni-code-app`)

Single source of truth for Omni-Code's typed settings system (Zod schema). Every setting shown in the UI is backed by real code. Settings whose backing subsystem is not yet built are marked **Planned** and **hidden from the UI** until that step ships.

## Architecture & Persistence
- **Schema:** `apps/desktop/src/shared/settingsSchema.ts` (Zod).
- **Precedence:** `defaults < user settings < project overrides (<project>/.omni/settings.json)`.
- **User storage:** SQLite `settings` table (`node:sqlite` behind `Database` interface) mirrored to human-readable `<userData>/settings.json`, watched with `fs.watch` and live-reloaded on external changes.
- **Project storage:** `<project>/.omni/settings.json` (created only when a user overrides a setting at Project scope).
- **Secrets:** Never stored in `settings.json`, SQLite plaintext, logs, renderer state, or Import/Export JSON. Stored exclusively via Electron `safeStorage` (Windows DPAPI).
- **Import / Export:** JSON export/import strips any key matching secret patterns defensively.

## Implemented Categories (Steps 1–2)

### 1. General (`general`)
| Key | Type | Default | Takes Effect | Restart? |
| --- | --- | --- | --- | --- |
| `general.profileName` | `string` | `""` | `HomeView.tsx` greeting | No |
| `general.startupBehavior` | `'home' \| 'last-project'` | `'last-project'` | `App.tsx` initial workspace load | Yes |
| `general.defaultLayout` | `'home-chat' \| 'editor'` | `'home-chat'` | `App.tsx` default view mode | No |
| `general.recentProjectsLimit` | `number` (1–50) | `12` | `TopBar.tsx` / `ProjectsView.tsx` list cap | No |
| `general.confirmOnQuit` | `boolean` | `true` | `main/index.ts` close guard when running | No |

### 2. Appearance (`appearance`)
| Key | Type | Default | Takes Effect | Restart? |
| --- | --- | --- | --- | --- |
| `appearance.effectsMode` | `'full' \| 'calm'` | `'full'` | `documentElement[data-effects]` + `tokens.css` | No |
| `appearance.theme` | `'emerald-dark' \| 'calm-dark' \| 'high-contrast'` | `'emerald-dark'` | `documentElement[data-theme]` + `tokens.css` | No |
| `appearance.accentColor` | `string` (hex) | `'#10b981'` | CSS var `--accent` live update | No |
| `appearance.uiFontSize` | `number` (11–18) | `13` | CSS var `--font-size-ui` live update | No |
| `appearance.uiDensity` | `'comfortable' \| 'compact'` | `'comfortable'` | `documentElement[data-density]` | No |
| `appearance.reducedMotion` | `'system' \| 'on' \| 'off'` | `'system'` | `documentElement[data-reduced-motion]` | No |

### 3. Agent Behavior (`agent`)
| Key | Type | Default | Takes Effect | Restart? |
| --- | --- | --- | --- | --- |
| `agent.maxSteps` | `number` (1–50) | `12` | `main/index.ts` → `AgentEngine({ maxSteps })` | No |
| `agent.streaming` | `boolean` | `true` | Engine turn request configuration | No |
| `agent.autoRetry` | `number` (0–3) | `1` | Transient error retry limit (never HTTP 400) | No |
| `agent.autoCreateCheckpoints` | `boolean` | `true` | Turn checkpoint flag passed to engine host | No |
| `agent.showToolOutputExpanded` | `boolean` | `false` | Default expansion state of tool cards | No |

### 4. Models & Providers (`providers`)
Dedicated UI backed by the `providers` SQLite table + `safeStorage` + `packages/engine/src/providers/registry.ts`.
Supports enable/disable, reorder, set default, duplicate, delete, Test Connection (real HTTP check with exact error reporting), save even if test fails (with warning), model list fetch from `/models`, search, and manual "add model by ID".

### 5. Rules & Memory (`rules`)
| Key | Type | Default | Takes Effect | Restart? |
| --- | --- | --- | --- | --- |
| `rules.loadAgentsMd` | `boolean` | `true` | Engine system prompt loader | No |
| `rules.agentsMdPath` | `string` | `'AGENTS.md'` | Relative path to rules file in workspace | No |
| `rules.globalInstructions` | `string` | `''` | Appended to Omni Agent system prompt | No |

### 6. Tools & Permissions (`permissions`)
| Key | Type | Default | Takes Effect | Restart? |
| --- | --- | --- | --- | --- |
| `permissions.defaultCommandPolicy` | `'ask' \| 'allow-workspace' \| 'deny'` | `'ask'` | `main/index.ts` `onBeforeCommand` policy | No |
| `permissions.writeOutsideWorkspace` | `'deny' \| 'ask'` | `'deny'` | `pathGuard` write policy | No |

### 7. About (`about`)
Read-only system info panel: Omni-Code version, Electron/Node/OS versions, copy-to-clipboard button, and plain privacy statement (no telemetry, secrets encrypted locally via OS keychain).

## Planned Categories (Hidden From UI Until Built)
These are explicitly **omitted from the Settings UI** right now so no dead or fake controls appear:
- **Editor (Monaco)** — ships with Step 5 when Monaco editor is installed.
- **Files & Workspace (exclusions, watcher, preview)** — ships with Step 5 file explorer.
- **Terminal (`node-pty` + `xterm.js`)** — ships with Step 4 when terminal is installed.
- **Git (auto-fetch, sign-off, commit style)** — ships with Step 6 full Git panel.
- **Context & Indexing (codebase index, @mentions)** — ships with Step 3/6.
- **MCP & Integrations (stdio/http MCP, GitHub token)** — ships with Step 6.
- **Keyboard Shortcuts editor** — ships with Step 6.
- **Privacy & Security (crash log viewer, data wipe)** — ships with Step 7.
- **Network (proxy, custom CA, offline mode)** — ships with Step 7.
- **Updates (electron-updater channel, release notes)** — ships with Step 7.
- **Advanced & Developer (DevTools, reset app, perf stats)** — ships with Step 7.
- **Model roles, fallback chain, local model auto-detect, usage & budgets** — ships in Settings Step 4.
- **Additional protocol adapters (Gemini, Vertex AI, Azure OpenAI, AWS Bedrock SigV4)** — ships in Settings Step 3.
