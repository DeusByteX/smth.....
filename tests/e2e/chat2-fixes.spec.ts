import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Chat Fixes 1, 2 & 3: Double Send, Self-Knowledge, Workspace & Trust', () => {
  test('prevents double send, answers model/tools from live system prompt, and enforces workspace + trust gates', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-chat2-'));
    const projectsBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-projects-base-'));
    const existingUntrustedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-untrusted-dir-'));

    let lastSystemPrompt = '';
    let chatTurnCalls = 0;

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'mock-model-v1', name: 'Mock Model v1' },
              { id: 'mock-model-v2', name: 'Mock Model v2' },
            ],
          })
        );
        return;
      }

      if (req.url === '/v1/chat/completions') {
        chatTurnCalls += 1;
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as {
            model?: string;
            messages?: Array<{ role: string; content?: string; tool_call_id?: string }>;
          };
          const msgs = parsed.messages ?? [];
          lastSystemPrompt = msgs.find((m) => m.role === 'system')?.content ?? '';
          const lastMsg = msgs[msgs.length - 1];

          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });

          // Tool result follow-up
          if (lastMsg?.role === 'tool') {
            const reply = `Finished tool step: ${lastMsg.content ?? ''}`;
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          const userText = String(lastMsg?.content ?? '').toLowerCase();

          if (userText.includes('which model') || userText.includes('what tools')) {
            const modelLine = lastSystemPrompt
              .split('\n')
              .find((l) => l.toLowerCase().includes('model:')) ?? '';
            const toolsLine = lastSystemPrompt
              .split('\n')
              .find((l) => l.toLowerCase().includes('enabled tools:')) ?? '';
            const reply = `Runtime -> ${modelLine} | ${toolsLine}`;
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          if (userText.includes('portfolio') || userText.includes('create index')) {
            const toolCalls = [
              {
                index: 0,
                id: `tc-write-${Date.now()}`,
                type: 'function',
                function: {
                  name: 'write_file',
                  arguments: JSON.stringify({
                    path: 'index.html',
                    content: '<!doctype html><html><body><h1>Portfolio</h1></body></html>',
                  }),
                },
              },
            ];
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: toolCalls } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `Ack: ${lastMsg?.content ?? ''}` } }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const addr = mockServer.address();
    const mockUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}/v1` : '';

    const electronApp = await electron.launch({
      args: [
        path.join(ROOT, 'apps/desktop/dist-electron/main/index.js'),
        `--user-data-dir=${userDataDir}`,
      ],
      cwd: ROOT,
      env: {
        ...process.env,
        OMNI_DEFAULT_PROJECTS_DIR: projectsBaseDir,
      },
    });

    try {
      const page = await electronApp.firstWindow();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForSelector('[data-testid="home-prompt-input"]');

      // Configure mock provider with two models
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('provider-name-input').fill('Mock Chat2 Provider');
      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('sk-mock-chat2-key');
      await page.getByTestId('provider-fetch-models-btn').click();
      await expect(page.getByTestId('models-selected-count')).toContainText('0 of 2 selected');
      await page.getByTestId('models-select-all').click();
      await page.getByTestId('models-add-selected').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('2 added');

      // 1. Double-send test: single Enter + rapid double Enter
      await page.getByTestId('nav-home').click();
      await page.getByTestId('home-prompt-input').fill('wsp');
      await page.getByTestId('home-prompt-input').press('Enter');
      await expect(page.getByTestId('chat-view')).toBeVisible();
      await expect(page.getByTestId('chat-messages')).toContainText('Ack: wsp');
      expect(await page.getByTestId('chat-msg-user').count()).toBe(1);

      // Rapid double Enter in chat input
      const chatInput = page.getByTestId('chat-input');
      await chatInput.fill('rapid-check');
      await chatInput.press('Enter');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-messages')).toContainText('Ack: rapid-check');
      expect(await page.getByTestId('chat-msg-user').count()).toBe(2);
      expect(chatTurnCalls).toBe(2);

      // 2. Self-knowledge: ask which model & what tools, then switch model
      await chatInput.fill('which model are you and what tools can you use');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-messages')).toContainText('mock-model-v1');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat2-self-knowledge.png') });

      // Switch model to mock-model-v2 and verify system prompt rebuilds
      await page.evaluate(async () => {
        const list = await window.omni.providers.list();
        const p = list[0];
        if (p) {
          await window.omni.providers.save({
            id: p.id,
            name: p.name,
            kind: p.kind,
            baseUrl: p.baseUrl,
            model: 'mock-model-v2',
            models: p.models,
          });
        }
      });
      await chatInput.fill('which model are you now');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-messages')).toContainText('mock-model-v2');

      // 3a. No project open -> write_file triggers "Choose a folder for this project"
      await chatInput.fill('create portfolio');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-workspace-prompt')).toBeVisible();
      await expect(page.getByTestId('chat-workspace-prompt')).toContainText('Choose a folder for this project');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat2-workspace-prompt.png') });

      // Create new folder -> continues turn and writes index.html inside projectsBaseDir
      await page.getByTestId('chat-create-folder-btn').click();
      await expect(page.getByTestId('chat-files-changed')).toContainText('index.html');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat2-trust-and-files.png') });

      // 3b. Open existing untrusted folder -> Open read-only -> write_file triggers inline Trust card -> Trust resumes turn
      await page.evaluate(async (dir) => {
        await window.omni.projects.select(dir);
      }, existingUntrustedDir);
      await chatInput.fill('create index.html in untrusted');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-trust-prompt')).toBeVisible();
      await expect(page.getByTestId('chat-trust-prompt')).toContainText(
        'This folder is not trusted. Trust it to let Omni Agent write files and run commands.'
      );
      await page.getByTestId('chat-trust-approve-btn').click();
      await expect(page.getByTestId('chat-messages')).toContainText('Finished tool step');
      expect(fs.existsSync(path.join(existingUntrustedDir, 'index.html'))).toBe(true);
    } finally {
      await electronApp.close();
      mockServer.closeAllConnections?.();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(projectsBaseDir, { recursive: true, force: true });
      fs.rmSync(existingUntrustedDir, { recursive: true, force: true });
    }
  });
});
