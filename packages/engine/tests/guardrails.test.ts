import http from 'node:http';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { AgentEngine, OpenAiCompatibleClient, buildDynamicSystemPrompt } from '../src/index';

describe('Chat Item 5: Model quality guardrails & tool_choice required', () => {
  it('system prompt includes coding-agent action guardrails', () => {
    const prompt = buildDynamicSystemPrompt({
      appName: 'Omni-Code',
      providerName: 'OpenAI',
      providerKind: 'openai',
      modelId: 'gpt-4o',
      workspaceRoot: 'C:\\proj',
      trustState: 'trusted',
      permissionMode: 'ask',
      enabledTools: ['read_file', 'write_file', 'run_command'],
      disabledTools: [],
      osLabel: 'win32',
      shellLabel: 'powershell.exe',
      dateIso: '2026-12-21',
      rulesFiles: [],
    });

    expect(prompt.toLowerCase()).toContain('act with tools');
    expect(prompt.toLowerCase()).toContain('list the full paths');
    expect(prompt.toLowerCase()).toContain('do not claim a capability is missing');
  });

  it('sends tool_choice: "required" when requested on OpenAI-compatible client', async () => {
    let capturedToolChoice: unknown;
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as { tool_choice?: unknown };
          capturedToolChoice = parsed.tool_choice;
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write('data: {"choices":[{"delta":{"content":"Used tools."}}]}\n\n');
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    const baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}/v1` : '';
    try {
      const client = new OpenAiCompatibleClient({ kind: 'openai', baseUrl, model: 'm1' });
      const engine = new AgentEngine({ llm: client, workspaceRoot: os.tmpdir() });
      const out = await engine.runTurn({ history: [], prompt: 'create app.js', toolChoice: 'required' });
      expect(out.status).toBe('completed');
      expect(capturedToolChoice).toBe('required');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
