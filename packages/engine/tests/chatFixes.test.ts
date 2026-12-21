import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AgentEngine,
  buildDynamicSystemPrompt,
  type LlmClient,
  type LlmResponse,
} from '../src/index';

describe('Item 2: Dynamic self-knowledge system prompt', () => {
  it('includes app name, provider, model, workspace, trust, permission mode, tools with reasons, OS, shell, date, and rules', () => {
    const prompt = buildDynamicSystemPrompt({
      appName: 'Omni-Code',
      providerName: 'NVIDIA NIM',
      providerKind: 'nvidia',
      modelId: 'meta/llama-3.3-70b-instruct',
      workspaceRoot: 'C:\\Projects\\demo',
      trustState: 'untrusted',
      permissionMode: 'ask',
      enabledTools: ['read_file', 'list_files', 'search_files', 'update_plan'],
      disabledTools: [
        { name: 'write_file', reason: 'Workspace is untrusted' },
        { name: 'edit_file', reason: 'Workspace is untrusted' },
        { name: 'run_command', reason: 'Workspace is untrusted' },
      ],
      osLabel: 'win32 (10.0)',
      shellLabel: 'powershell.exe',
      dateIso: '2026-12-21',
      rulesFiles: ['AGENTS.md'],
    });

    expect(prompt).toContain('Omni-Code');
    expect(prompt).toContain('NVIDIA NIM');
    expect(prompt).toContain('meta/llama-3.3-70b-instruct');
    expect(prompt).toContain('C:\\Projects\\demo');
    expect(prompt).toContain('untrusted');
    expect(prompt).toContain('ask');
    expect(prompt).toContain('read_file');
    expect(prompt).toContain('write_file (disabled: Workspace is untrusted)');
    expect(prompt).toContain('run_command (disabled: Workspace is untrusted)');
    expect(prompt).toContain('powershell.exe');
    expect(prompt).toContain('2026-12-21');
    expect(prompt).toContain('AGENTS.md');
  });

  it('reports workspace "none" and no-workspace when no folder is open', () => {
    const prompt = buildDynamicSystemPrompt({
      appName: 'Omni-Code',
      providerName: 'OpenAI',
      providerKind: 'openai',
      modelId: 'gpt-4o-mini',
      workspaceRoot: null,
      trustState: 'no-workspace',
      permissionMode: 'ask',
      enabledTools: ['update_plan'],
      disabledTools: [{ name: 'run_command', reason: 'No workspace folder is open' }],
      osLabel: 'win32',
      shellLabel: 'powershell.exe',
      dateIso: '2026-12-21',
      rulesFiles: [],
    });

    expect(prompt).toContain('Workspace: none');
    expect(prompt).toContain('no-workspace');
    expect(prompt).toContain('Rules files: none');
  });
});

describe('Item 3: Unified workspace & trust gate for writes and commands', () => {
  it('blocks both write_file and run_command identically when untrusted', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-trust-gate-'));
    try {
      let step = 0;
      const llm: LlmClient = {
        async streamChat() {
          step += 1;
          if (step === 1) {
            return {
              content: '',
              toolCalls: [
                {
                  id: 'tc-write',
                  name: 'write_file',
                  arguments: JSON.stringify({ path: 'index.html', content: '<h1>hi</h1>' }),
                },
                {
                  id: 'tc-cmd',
                  name: 'run_command',
                  arguments: JSON.stringify({ command: 'echo hello' }),
                },
              ],
            } satisfies LlmResponse;
          }
          return { content: 'Done', toolCalls: [] };
        },
      };

      const checkTrust = async () => ({
        allowed: false,
        reason: 'Workspace is untrusted.',
      });

      const results: Array<{ name: string; ok: boolean; output: string }> = [];
      const engine = new AgentEngine({
        llm,
        workspaceRoot: tmpDir,
        onBeforeWrite: checkTrust,
        onBeforeCommand: checkTrust,
      });
      engine.on((ev) => {
        if (ev.type === 'tool:result') {
          results.push({ name: ev.name, ok: ev.ok, output: ev.output });
        }
      });

      await engine.runTurn({ history: [], prompt: 'create site and run echo' });
      expect(results).toHaveLength(2);
      expect(results[0]).toMatchObject({ name: 'write_file', ok: false });
      expect(results[1]).toMatchObject({ name: 'run_command', ok: false });
      expect(fs.existsSync(path.join(tmpDir, 'index.html'))).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('switches workspaceRoot when onBeforeWrite resolves a newly chosen folder', async () => {
    const initialDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-noworkspace-'));
    const chosenDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-chosen-'));
    try {
      let step = 0;
      const llm: LlmClient = {
        async streamChat() {
          step += 1;
          if (step === 1) {
            return {
              content: '',
              toolCalls: [
                {
                  id: 'tc-write',
                  name: 'write_file',
                  arguments: JSON.stringify({ path: 'index.html', content: '<h1>Portfolio</h1>' }),
                },
              ],
            };
          }
          return { content: 'Created index.html', toolCalls: [] };
        },
      };

      const engine = new AgentEngine({
        llm,
        workspaceRoot: initialDir,
        onBeforeWrite: async () => ({ allowed: true, workspaceRoot: chosenDir }),
      });

      const out = await engine.runTurn({ history: [], prompt: 'create portfolio' });
      expect(out.status).toBe('completed');
      expect(fs.existsSync(path.join(initialDir, 'index.html'))).toBe(false);
      expect(fs.readFileSync(path.join(chosenDir, 'index.html'), 'utf8')).toBe('<h1>Portfolio</h1>');
    } finally {
      fs.rmSync(initialDir, { recursive: true, force: true });
      fs.rmSync(chosenDir, { recursive: true, force: true });
    }
  });
});
