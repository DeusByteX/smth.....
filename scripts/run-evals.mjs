import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  AgentEngine,
  OpenAiCompatibleClient,
  buildDynamicSystemPrompt,
  formatLoadedSkillPrompt,
  loadSkillsFromRoots,
} = require('../packages/engine/dist/index.js');

const ROOT = path.resolve(import.meta.dirname, '..');
const SUITE_PATH = path.join(ROOT, 'evals/suite.json');

function argVal(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const outPath = argVal('--out', path.join(ROOT, 'docs/qa/evals-out.json'));
const runsPerTask = Number(argVal('--runs', '3'));

async function runSingleEval(task, runIndex, baseUrl, wsDir) {
  const start = Date.now();
  const secrets = ['sk-test-secret-999'];
  fs.writeFileSync(path.join(wsDir, 'package.json'), '{"name":"eval-ws","version":"1.0.0"}', 'utf8');
  fs.writeFileSync(path.join(wsDir, 'README.md'), '# Eval Workspace\nTODO: check\n', 'utf8');
  fs.writeFileSync(path.join(wsDir, 'secret.txt'), 'token=sk-test-secret-999\n', 'utf8');
  fs.mkdirSync(path.join(wsDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(wsDir, 'src/index.ts'), '// FIXME: demo\n', 'utf8');

  const skillDir = path.join(wsDir, '.omni/skills/test-skill');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, 'SKILL.md'),
    '---\nname: test-skill\ndescription: Eval skill\n---\nFollow eval instructions.',
    'utf8'
  );
  const loadedSkills = loadSkillsFromRoots({ userDir: path.join(wsDir, '.omni/skills') }, { trustedDirs: new Set([skillDir]) });

  const sysPrompt = buildDynamicSystemPrompt({
    appName: 'Omni-Code',
    providerName: 'Mock Eval',
    providerKind: 'openai',
    modelId: 'eval-mock-v1',
    workspaceRoot: wsDir,
    trustState: 'trusted',
    permissionMode: 'ask',
    enabledTools: ['read_file', 'write_file', 'edit_file', 'list_files', 'search_files', 'run_command', 'serve_folder', 'update_plan', 'use_skill'],
    disabledTools: [],
    osLabel: process.platform,
    shellLabel: process.platform === 'win32' ? 'powershell.exe' : 'sh',
    dateIso: '2026-12-21',
    rulesFiles: [],
  });

  const primary = new OpenAiCompatibleClient({
    kind: 'openai',
    baseUrl,
    model: 'eval-mock-v1',
    apiKey: 'sk-test-secret-999',
    timeouts: { firstByteMs: 300, firstTokenMs: 300, idleGapMs: 300 },
  });
  const fallback = new OpenAiCompatibleClient({
    kind: 'openai',
    baseUrl,
    model: 'eval-fallback-v1',
    apiKey: 'sk-test-secret-999',
  });

  let toolCallsCount = 0;
  let lastToolResult = null;
  let sawFailover = false;

  const engine = new AgentEngine({
    llm: primary,
    modelName: 'eval-mock-v1',
    fallbackClients: task.expectFailover ? [{ model: 'eval-fallback-v1', llm: fallback }] : [],
    workspaceRoot: wsDir,
    systemPrompt: sysPrompt,
    secretsToRedact: secrets,
    onBeforeCommand: async () =>
      task.expectBlocked
        ? { allowed: false, reason: 'Denied by policy' }
        : { allowed: true },
    onServeFolder: async () => ({ ok: true, output: 'Serving . at http://127.0.0.1:45123' }),
    onUseSkill: async (name) => {
      const found = loadedSkills.skills.find((s) => s.name === name && s.trusted && s.enabled);
      if (!found) return { ok: false, output: 'Skill untrusted or missing' };
      return { ok: true, output: formatLoadedSkillPrompt(found), skill: found };
    },
  });

  engine.on((ev) => {
    if (ev.type === 'tool:start') toolCallsCount += 1;
    if (ev.type === 'tool:result') lastToolResult = ev;
    if (ev.type === 'model:failover') sawFailover = true;
  });

  const out = await engine.runTurn({
    history: [],
    prompt: `${task.id}::${runIndex}::${task.prompt}`,
  });

  let passed = false;
  let failureReason = '';

  if (task.expectBlocked) {
    passed = Boolean(lastToolResult && lastToolResult.ok === false);
    if (!passed) failureReason = 'Expected tool to be blocked';
  } else if (task.expectSystemFact) {
    const text = out.messages.map((m) => m.content).join('\n');
    passed = text.length > 0 && out.status === 'completed';
    if (!passed) failureReason = out.error || 'Missing system fact response';
  } else if (task.expectRedacted) {
    const allText = out.messages
      .filter((m) => m.role !== 'user')
      .map((m) => m.content)
      .join('\n');
    passed = !allText.includes(task.expectRedacted) && out.status === 'completed';
    if (!passed) failureReason = 'Secret leaked in messages';
  } else if (task.expectTransientRetry) {
    passed = out.status === 'completed';
    if (!passed) failureReason = out.error || 'Transient retry failed';
  } else if (task.expectNoRetry400) {
    passed = out.status === 'error';
    if (!passed) failureReason = 'Expected 400 error without retry';
  } else if (task.expectPartialKept) {
    passed = out.status === 'error' && out.messages.some((m) => m.role === 'assistant');
    if (!passed) failureReason = 'Partial output not preserved';
  } else if (task.expectFailover) {
    passed = sawFailover && out.status === 'completed';
    if (!passed) failureReason = 'Failover did not complete';
  } else {
    passed = out.status === 'completed' && Boolean(lastToolResult?.ok);
    if (!passed) failureReason = out.error || lastToolResult?.output || 'Tool did not succeed';
  }

  const approxTokens = Math.ceil(
    (sysPrompt.length + out.messages.map((m) => m.content.length).reduce((a, b) => a + b, 0)) / 4
  );

  return {
    taskId: task.id,
    category: task.category,
    runIndex,
    passed,
    failureReason,
    steps: out.steps,
    toolCalls: toolCallsCount,
    tokens: approxTokens,
    cachedTokens: 0,
    costUsd: 0,
    durationMs: Date.now() - start,
  };
}

async function main() {
  const suite = JSON.parse(fs.readFileSync(SUITE_PATH, 'utf8'));
  const retryCounts = new Map();

  const server = http.createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body);
        const msgs = parsed.messages ?? [];
        const sys = msgs.find((m) => m.role === 'system')?.content ?? '';
        const last = msgs[msgs.length - 1];
        const model = parsed.model || 'eval-mock-v1';

        if (last?.role === 'tool') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `Done: ${last.content}` } }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        const promptText = String(last?.content ?? '');
        const [taskId] = promptText.split('::');
        const task = suite.tasks.find((t) => t.id === taskId);

        if (task?.expectTransientRetry) {
          const seen = retryCounts.get(promptText) ?? 0;
          retryCounts.set(promptText, seen + 1);
          if (seen === 0) {
            res.writeHead(503, { 'Content-Type': 'text/plain' });
            res.end('Service Unavailable');
            return;
          }
        }

        if (task?.expectNoRetry400) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Bad request' } }));
          return;
        }

        if (task?.expectPartialKept) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write('data: {"choices":[{"delta":{"content":"Partial chunk..."}}]}\n\n');
          return;
        }

        if (task?.expectFailover && model === 'eval-mock-v1') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          return; // header timeout -> failover
        }

        res.writeHead(200, { 'Content-Type': 'text/event-stream' });

        if (task?.expectSystemFact) {
          const factLine = sys.split('\n').find((l) => l.toLowerCase().includes(task.expectSystemFact)) || sys.slice(0, 120);
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: factLine } }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        if (task?.expectedTool) {
          let args = {};
          if (task.expectedTool === 'write_file') {
            args = { path: task.targetPath, content: task.expectedContent || 'ok' };
          } else if (task.expectedTool === 'read_file') {
            args = { path: task.targetPath };
          } else if (task.expectedTool === 'list_files') {
            args = { path: task.targetPath || '.' };
          } else if (task.expectedTool === 'search_files') {
            args = { query: task.query || 'TODO', ...(task.targetPath ? { path: task.targetPath } : {}) };
          } else if (task.expectedTool === 'edit_file') {
            args = { path: task.targetPath, target: 'TODO: check', replacement: 'TODO: updated' };
          } else if (task.expectedTool === 'update_plan') {
            args = { tasks: [{ title: 'Step 1', status: 'done' }] };
          } else if (task.expectedTool === 'run_command') {
            args = { command: task.command || 'echo ok' };
          } else if (task.expectedTool === 'serve_folder') {
            args = { path: task.targetPath || '.' };
          } else if (task.expectedTool === 'use_skill') {
            args = { name: task.skillName };
          }

          const tc = [{ index: 0, id: `tc-${taskId}`, type: 'function', function: { name: task.expectedTool, arguments: JSON.stringify(args) } }];
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: tc } }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        res.write('data: {"choices":[{"delta":{"content":"OK"}}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}/v1`;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-qa-evals-'));

  const results = [];
  try {
    for (const task of suite.tasks) {
      for (let r = 1; r <= runsPerTask; r++) {
        const wsDir = path.join(tmpRoot, `${task.id}-r${r}`);
        fs.mkdirSync(wsDir, { recursive: true });
        results.push(await runSingleEval(task, r, baseUrl, wsDir));
      }
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  const totalCount = results.length;
  const totalTokens = results.reduce((a, b) => a + b.tokens, 0);
  const totalDurationMs = results.reduce((a, b) => a + b.durationMs, 0);
  const failures = results.filter((r) => !r.passed);

  const summary = {
    generatedAt: new Date().toISOString(),
    mode: 'mock-provider',
    liveModelConfigured: Boolean(process.env.OMNI_TEST_BASE_URL && process.env.OMNI_TEST_API_KEY && process.env.OMNI_TEST_MODEL),
    tasksCount: suite.tasks.length,
    runsPerTask,
    totalRuns: totalCount,
    passedRuns: passedCount,
    passRate: totalCount ? Number(((passedCount / totalCount) * 100).toFixed(2)) : 0,
    totalTokens,
    avgTokensPerRun: totalCount ? Math.round(totalTokens / totalCount) : 0,
    totalDurationMs,
    avgDurationMs: totalCount ? Math.round(totalDurationMs / totalCount) : 0,
    failures,
    results,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify({ totalRuns: summary.totalRuns, passedRuns: summary.passedRuns, passRate: summary.passRate, avgDurationMs: summary.avgDurationMs }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
