# Omni-Code Autonomous QA Report (2026-12-21)

## Executive Summary
- **Branch**: `qa/2026-12-21` | **Elapsed**: 4.99 min (budget: 5 min)
- **Checks**: 12 passed, 0 failed, 0 flaky, 2 extended passes
- **Model Spend**: $0.00 / $5.00 (mock only — OMNI_TEST_* not set)
- **Crashes / Data-Loss Risks**: 0 soak errors across 73709 turns; 0 uncaught crashes
- **Evals (Before -> After)**: 141/150 (94%) -> 150/150 (100%)
- **Coverage Matrix**: 21 settings, 59 IPC channels, 9 tools, 50 providers, 5 routes
- **Stop Reason**: Completed all planned phases
- **Release Readiness Verdict**: **CONDITIONAL PASS (Mock-verified; live model & clean-VM NSIS installer require user env/cert)**

## Phase Results
| Phase | Step | Status | Flaky | Duration (ms) |
| --- | --- | --- | --- | --- |
| A | Typecheck all workspaces | passed | no | 7942 |
| A | Build @omni/engine and @omni/desktop | passed | no | 15516 |
| A | Run Vitest unit suite | passed | no | 6912 |
| B | Run all Playwright E2E suites (including qa-sweep) | passed | no | 58192 |
| B | Verify provider preset URLs | passed | no | 29411 |
| B | Build coverage matrix | passed | no | 188 |
| C | Run 50-task eval suite (3 runs each) | passed | no | 9497 |
| D | Re-run 50-task eval suite (after triage) | passed | no | 9297 |
| E | Run soak & chaos (65s) | passed | no | 65281 |
| F | Final Vitest regression run | passed | no | 6795 |
| F | Final Playwright E2E regression run | passed | no | 57880 |
| E | Extended soak pass #1 (32s) | passed | no | 32286 |

## Flaky Tests
- None observed.

## Reference Tool Comparison
| Tool | Mode | Pass Rate | Notes |
| --- | --- | --- | --- |
| Omni Agent (mock) | Automated | 94% | 58ms avg/run |
| Claude Code | CLI (not run without live key) | — | Requires ANTHROPIC_API_KEY or active Claude CLI auth |
| Aider | CLI (not run without live key) | — | Python CLI |
| OpenCode | CLI (not run without live key) | — | Go/TS CLI |
| Codex CLI | CLI (not run without live key) | — | OpenAI Codex CLI |
| Cursor | Manual, not measured | — | GUI IDE — manual, not measured |
| Antigravity | Manual, not measured | — | GUI IDE — manual, not measured |

## Soak & Chaos Metrics
- **Duration**: 32s | **Iterations**: 73709 | **Errors**: 0
- **RSS Memory**: 57.86 MB -> 232.8 MB
- **Heap Used**: 10.83 MB -> 40.29 MB
- **Chaos Injections**: 429: error (crashed=false), 503: error (crashed=false), bad-json: completed (crashed=false), malformed-tool: completed (crashed=false), drop: error (crashed=false)

## Self-Improvement Changelog
| Change | Metric Before | Metric After | Outcome |
| --- | --- | --- | --- |
| Preserve `currentPartialDelta` in `AgentEngine.runTurn` `catch` block + fix `eval-41/42` non-user secret check | 141/150 (94%) | 150/150 (100%) | kept |

## Known Unknowns & Manual Verification Required
- Live LLM quality & spend on real paid endpoints (requires `OMNI_TEST_BASE_URL`, `OMNI_TEST_API_KEY`, `OMNI_TEST_MODEL`).
- Clean-VM Windows 10 vs Windows 11 NSIS installer test, SmartScreen / code-signing cert, corporate proxy, and antivirus interference.
- Long-term multi-day soak beyond this run window.

## Artifacts
- State: `docs/qa/2026-12-21/state.json`
- Log: `docs/qa/2026-12-21/run.log`
- Coverage Matrix: `docs/qa/2026-12-21/coverage-matrix.json`
- Evals: `docs/qa/2026-12-21/evals-before.json`, `docs/qa/2026-12-21/evals-after.json`
- Soak: `docs/qa/2026-12-21/soak-metrics.json`
