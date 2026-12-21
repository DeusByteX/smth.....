import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentEngine } from '../src/engine/agentEngine';
import { LlmError, type LlmClient, type LlmStreamRequest, type LlmStreamResponse } from '../src/engine/llmClient';
import { PathSecurityError, resolveWorkspacePath } from '../src/engine/pathGuard';
import { redactSecrets } from '../src/shared/redact';
import type { EngineEvent } from '../src/shared/types';

class MockLlmClient implements LlmClient {
  public calls = 0;
  private readonly handler: (req: LlmStreamRequest, callIndex: number) => Promise<LlmStreamResponse>;

  constructor(handler: (req: LlmStreamRequest, callIndex: number) => Promise<LlmStreamResponse>) {
    this.handler = handler;
  }

  async streamChat(req: LlmStreamRequest): Promise<LlmStreamResponse> {
    this.calls += 1;
    return this.handler(req, this.calls);
  }
}

describe('AgentEngine & Security Gates', () => {
  let tmpWorkspace: string;

  beforeEach(() => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-code-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  });

  it('executes a multi-step tool loop and emits ordered events', async () => {
    const llm = new MockLlmClient(async (req, call) => {
      if (call === 1) {
        return {
          content: '',
          toolCalls: [
            {
              id: 'tc-1',
              name: 'write_file',
              arguments: JSON.stringify({ path: 'hello.txt', content: 'hello world' }),
            },
          ],
        };
      }
      if (call === 2) {
        return {
          content: '',
          toolCalls: [
            {
              id: 'tc-2',
              name: 'edit_file',
              arguments: JSON.stringify({ path: 'hello.txt', target: 'world', replacement: 'omni' }),
            },
          ],
        };
      }
      req.onDelta('Done! ');
      req.onDelta('Updated hello.txt.');
      return { content: 'Done! Updated hello.txt.', toolCalls: [] };
    });

    const engine = new AgentEngine({ llm, workspaceRoot: tmpWorkspace });
    const events: EngineEvent[] = [];
    engine.on((e) => events.push(e));

    const result = await engine.runTurn({ history: [], prompt: 'Create and update hello.txt' });

    expect(result.status).toBe('completed');
    expect(result.steps).toBe(3);
    expect(fs.readFileSync(path.join(tmpWorkspace, 'hello.txt'), 'utf8')).toBe('hello omni');
    expect(events.map((e) => e.type)).toEqual([
      'turn:start',
      'tool:start',
      'tool:result',
      'tool:start',
      'tool:result',
      'stream:delta',
      'stream:delta',
      'turn:end',
    ]);
  });

  it('cancels an in-flight turn via cancel()', async () => {
    const llm = new MockLlmClient(async (req) => {
      return await new Promise<LlmStreamResponse>((_resolve, reject) => {
        req.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const engine = new AgentEngine({ llm, workspaceRoot: tmpWorkspace });
    const turnPromise = engine.runTurn({ history: [], prompt: 'Hang forever' });
    setTimeout(() => engine.cancel(), 20);

    const result = await turnPromise;
    expect(result.status).toBe('cancelled');
  });

  it('retries once on transient HTTP 503 error and succeeds', async () => {
    const llm = new MockLlmClient(async (req, call) => {
      if (call === 1) {
        throw new LlmError('Service Unavailable', 503);
      }
      req.onDelta('Recovered');
      return { content: 'Recovered', toolCalls: [] };
    });

    const engine = new AgentEngine({ llm, workspaceRoot: tmpWorkspace });
    const result = await engine.runTurn({ history: [], prompt: 'Test retry' });

    expect(llm.calls).toBe(2);
    expect(result.status).toBe('completed');
  });

  it('never retries on HTTP 400 bad request', async () => {
    const llm = new MockLlmClient(async () => {
      throw new LlmError('HTTP 400: Bad Request', 400);
    });

    const engine = new AgentEngine({ llm, workspaceRoot: tmpWorkspace });
    const result = await engine.runTurn({ history: [], prompt: 'Bad request' });

    expect(llm.calls).toBe(1);
    expect(result.status).toBe('error');
    expect(result.error).toContain('400');
  });

  it('rejects path traversal and symlink escapes outside workspaceRoot', () => {
    expect(() => resolveWorkspacePath(tmpWorkspace, '../outside.txt')).toThrow(PathSecurityError);
    expect(() => resolveWorkspacePath(tmpWorkspace, path.resolve(tmpWorkspace, '..', 'escape.txt'))).toThrow(
      PathSecurityError
    );

    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-outside-'));
    const outsideFile = path.join(outsideDir, 'secret.txt');
    fs.writeFileSync(outsideFile, 'top-secret', 'utf8');

    const linkPath = path.join(tmpWorkspace, 'link.txt');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideFile, linkPath);
      symlinkCreated = true;
    } catch {
      // On Windows without Developer Mode, file symlinks may require elevation; try junction on dir
      try {
        fs.symlinkSync(outsideDir, path.join(tmpWorkspace, 'linkdir'), 'junction');
        expect(() => resolveWorkspacePath(tmpWorkspace, 'linkdir/secret.txt')).toThrow(PathSecurityError);
      } catch {
        // Skip symlink assertion if OS blocks both
      }
    }

    if (symlinkCreated) {
      expect(() => resolveWorkspacePath(tmpWorkspace, 'link.txt')).toThrow(PathSecurityError);
    }

    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  it('redacts API keys and secrets in tool outputs and streams', async () => {
    const rawKey = 'sk-proj-1234567890abcdef1234567890';
    const customSecret = 'my-super-secret-token-value';
    expect(redactSecrets(`Authorization: Bearer ${rawKey}`, [customSecret])).not.toContain(rawKey);
    expect(redactSecrets(`key=${customSecret}`, [customSecret])).not.toContain(customSecret);

    fs.writeFileSync(path.join(tmpWorkspace, 'env.txt'), `OPENAI_API_KEY=${rawKey}\nCUSTOM=${customSecret}`, 'utf8');

    const llm = new MockLlmClient(async (req, call) => {
      if (call === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'tc-read', name: 'read_file', arguments: JSON.stringify({ path: 'env.txt' }) }],
        };
      }
      req.onDelta(`Saw key ${rawKey}`);
      return { content: `Saw key ${rawKey}`, toolCalls: [] };
    });

    const engine = new AgentEngine({
      llm,
      workspaceRoot: tmpWorkspace,
      secretsToRedact: [customSecret],
    });
    const result = await engine.runTurn({ history: [], prompt: 'Read env.txt' });

    const serialized = JSON.stringify(result.messages);
    expect(serialized).not.toContain(rawKey);
    expect(serialized).not.toContain(customSecret);
  });
});
