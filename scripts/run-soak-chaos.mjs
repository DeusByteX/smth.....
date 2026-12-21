import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { AgentEngine, OpenAiCompatibleClient } = require('../packages/engine/dist/index.js');

const ROOT = path.resolve(import.meta.dirname, '..');

function argVal(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const outPath = argVal('--out', path.join(ROOT, 'docs/qa/soak-metrics.json'));
const durationSeconds = Number(argVal('--seconds', '30'));

async function main() {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-qa-soak-'));
  let chaosMode = 'normal';

  const server = http.createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (chaosMode === '429') {
          res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
          res.end(JSON.stringify({ error: { message: 'Rate limit storm' } }));
          return;
        }
        if (chaosMode === '503') {
          res.writeHead(503, { 'Content-Type': 'text/plain' });
          res.end('Service Unavailable');
          return;
        }
        if (chaosMode === 'bad-json') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write('data: {not-valid-json\n\n');
          res.write('data: {"choices":[{"delta":{"content":"Recovered after malformed SSE"}}]}\n\n');
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        if (chaosMode === 'malformed-tool') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      { index: 0, id: 'tc-bad', type: 'function', function: { name: 'write_file', arguments: '{broken' } },
                    ],
                  },
                },
              ],
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        if (chaosMode === 'drop') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write('data: {"choices":[{"delta":{"content":"Partial before drop "}}]}\n\n');
          setTimeout(() => res.destroy(), 30);
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Soak turn ok"}}]}\n\n');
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

  const samples = [];
  const chaosResults = [];
  const deadline = Date.now() + durationSeconds * 1000;
  let iterations = 0;
  let errors = 0;

  try {
    const client = new OpenAiCompatibleClient({
      kind: 'openai',
      baseUrl,
      model: 'soak-model',
      apiKey: 'sk-soak-secret-123',
      timeouts: { firstByteMs: 500, firstTokenMs: 500, idleGapMs: 500 },
    });

    // Chaos injections
    for (const mode of ['429', '503', 'bad-json', 'malformed-tool', 'drop']) {
      chaosMode = mode;
      const engine = new AgentEngine({
        llm: client,
        workspaceRoot: wsDir,
        maxSteps: 2,
        secretsToRedact: ['sk-soak-secret-123'],
      });
      const out = await engine.runTurn({ history: [], prompt: `chaos-${mode}` });
      chaosResults.push({
        mode,
        status: out.status,
        crashed: false,
        partialPreserved: mode === 'drop' ? out.messages.some((m) => m.role === 'assistant') : undefined,
      });
    }

    // Soak loop
    chaosMode = 'normal';
    let lastSampleAt = 0;
    while (Date.now() < deadline) {
      iterations += 1;
      const t0 = performance.now();
      const engine = new AgentEngine({ llm: client, workspaceRoot: wsDir, maxSteps: 2 });
      const out = await engine.runTurn({ history: [], prompt: `soak-${iterations}` });
      if (out.status !== 'completed') errors += 1;
      const lagMs = Number((performance.now() - t0).toFixed(2));

      if (Date.now() - lastSampleAt >= 2000 || samples.length === 0) {
        lastSampleAt = Date.now();
        const mem = process.memoryUsage();
        samples.push({
          t: new Date().toISOString(),
          iteration: iterations,
          rssMb: Number((mem.rss / 1024 / 1024).toFixed(2)),
          heapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(2)),
          turnLatencyMs: lagMs,
        });
      }
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    fs.rmSync(wsDir, { recursive: true, force: true });
  }

  const report = {
    generatedAt: new Date().toISOString(),
    durationSeconds,
    iterations,
    errors,
    chaosResults,
    samples,
    rssStartMb: samples[0]?.rssMb ?? 0,
    rssEndMb: samples[samples.length - 1]?.rssMb ?? 0,
    heapStartMb: samples[0]?.heapUsedMb ?? 0,
    heapEndMb: samples[samples.length - 1]?.heapUsedMb ?? 0,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify({ iterations, errors, chaosCount: chaosResults.length, rssStartMb: report.rssStartMb, rssEndMb: report.rssEndMb }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
