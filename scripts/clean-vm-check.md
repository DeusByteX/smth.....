# Clean VM Install & Robustness Checklist

Run this checklist before shipping an installer to catch environment issues that never appear on a dev machine.

## Test Matrix
1. **Fresh Windows 10 x64 VM** (no Node, no Python, no Git, no VS Build Tools)
2. **Fresh Windows 11 x64 VM** (display scaling 100%, 125%, 150%, 200%)
3. **Corporate proxy VM** (HTTP/HTTPS proxy with auth + custom root CA certificate)

## Verification Steps
- [ ] Run per-user NSIS installer (`Omni-Code-Setup-*.exe`) with a **standard (non-admin)** account.
- [ ] Launch from the Desktop shortcut; verify window becomes visible in **under 2 seconds**.
- [ ] Check **Settings → Diagnostics → Run checks**:
  - [ ] User-data folder write access: **PASS**
  - [ ] OS Keychain (`safeStorage`): **PASS**
  - [ ] Ripgrep bundled binary: **PASS**
  - [ ] Git CLI: shows clear **WARN (`git not found on PATH`)** with download link if Git is absent — must NOT crash.
  - [ ] Click **Copy diagnostics** and verify zero keys, zero UUIDs, zero account IDs, and `<user>` in place of your username.
- [ ] Open a project folder whose path contains **spaces and Unicode** (e.g., `C:\Users\<user>\Documents\my project 测试`).
- [ ] Test adding a provider with an invalid key: verify friendly 1-sentence error + 1 suggested fix, raw JSON only under **Details**.
- [ ] Test adding a local Ollama provider when Ollama is **not running**: verify friendly start hint (`ollama serve`).
- [ ] Disconnect network / enable Airplane Mode: verify clean offline message with retry option (no crash or hung UI).
- [ ] Check window controls (`_`, `□`, `×`) and sticky **Settings** header at **1280×720** and **1920×1080** across 100%–200% DPI scaling.
