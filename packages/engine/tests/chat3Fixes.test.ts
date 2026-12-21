import http from 'node:http';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { AgentEngine, executeTool, type LlmClient } from '../src/index';

describe('Chat3 Fixes: check_url, list_processes, and glued-sentence prevention', () => {
  it('check_url returns status, timing, and first 200 bytes for live URL and error for dead port', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<h1>Hello Check</h1>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    const port = addr && typeof addr === 'object' ? addr.port : 0;

    try {
      const okRes = await executeTool(
        'check_url',
        { url: `http://127.0.0.1:${port}` },
        { workspaceRoot: os.tmpdir(), signal: new AbortController().signal }
      );
      expect(okRes.ok).toBe(true);
      expect(okRes.output).toContain('200');
      expect(okRes.output).toContain('Hello Check');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }

    const deadRes = await executeTool(
      'check_url',
      { url: `http://127.0.0.1:${port}` },
      { workspaceRoot: os.tmpdir(), signal: new AbortController().signal }
    );
    expect(deadRes.ok).toBe(false);
  });

  it('list_processes returns tracked processes from context', async () => {
    const res = await executeTool(
      'list_processes',
      {},
      {
        workspaceRoot: os.tmpdir(),
        signal: new AbortController().signal,
        onListProcesses: async () => [
          {
            id: 'srv-1',
            kind: 'serve',
            label: 'Static server (.)',
            port: 54321,
            url: 'http://127.0.0.1:54321',
            status: 'running',
            uptimeMs: 1200,
            logTail: 'Serving .',
          },
        ],
      }
    );
    expect(res.ok).toBe(true);
    expect(res.output).toContain('54321');
    expect(res.output).toContain('running');
  });

  it('inserts a paragraph break between text segments separated by tool calls', async () => {
    let step = 0;
    const llm: LlmClient = {
      async streamChat({ onDelta }) {
        step += 1;
        if (step === 1) {
          onDelta('Nothing is listening.');
          return {
            content: 'Nothing is listening.',
            toolCalls: [{ id: 'tc-1', name: 'list_files', arguments: '{}' }],
          };
        }
        onDelta('The server has been started.');
        return { content: 'The server has been started.', toolCalls: [] };
      },
    };

    let combinedStream = '';
    const engine = new AgentEngine({ llm, workspaceRoot: os.tmpdir() });
    engine.on((ev) => {
      if (ev.type === 'stream:delta') combinedStream += ev.delta;
    });

    await engine.runTurn({ history: [], prompt: 'check' });
    expect(combinedStream).not.toContain('listening.The server');
    expect(combinedStream).toContain('listening.\n\nThe server');
  });
});
