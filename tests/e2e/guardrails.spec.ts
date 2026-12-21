import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Chat Item 5: Model Quality Guardrails & Retry with Tools Required (E2E)', () => {
  test('shows "This model didn\'t use tools" hint when task returns no tool calls, then retries with tool_choice=required', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-guardrails-'));
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-guardrails-proj-'));

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-lazy-model', name: 'Mock Lazy Model' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as {
            tool_choice?: string;
            messages?: Array<{ role: string; content?: string }>;
          };
          const msgs = parsed.messages ?? [];
          const last = msgs[msgs.length - 1];

          res.writeHead(200, { 'Content-Type': 'text/event-stream' });

          if (last?.role === 'tool') {
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `Created ${last.content}` } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          if (parsed.tool_choice === 'required') {
            const toolCalls = [
              {
                index: 0,
                id: 'tc-req-1',
                type: 'function',
                function: {
                  name: 'write_file',
                  arguments: JSON.stringify({ path: 'hello.txt', content: 'Created with tools required!' }),
                },
              },
            ];
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: toolCalls } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          // Lazy text-only answer on first attempt
          res.write('data: {"choices":[{"delta":{"content":"You can create hello.txt yourself."}}]}\n\n');
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((r) => mockServer.listen(0, '127.0.0.1', r));
    const addr = mockServer.address();
    const mockUrl = `http://127.0.0.1:${addr.port}/v1`;

    const electronApp = await electron.launch({
      args: [
        path.join(ROOT, 'apps/desktop/dist-electron/main/index.js'),
        `--user-data-dir=${userDataDir}`,
      ],
      cwd: ROOT,
    });

    try {
      const page = await electronApp.firstWindow();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForSelector('[data-testid="nav-settings"]');

      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('provider-name-input').fill('Lazy Model Provider');
      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('sk-mock-lazy');
      await page.getByTestId('provider-fetch-models-btn').click();
      await page.getByTestId('models-select-all').click();
      await page.getByTestId('models-add-selected').click();

      // Open trusted project
      await page.evaluate(async (dir) => {
        await window.omni.workspace.trust(dir);
      }, projectDir);

      await page.getByTestId('nav-home').click();
      await page.getByTestId('home-prompt-input').fill('create hello.txt');
      await page.getByTestId('home-prompt-input').press('Enter');

      await expect(page.getByTestId('chat-no-tools-hint')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat-no-tools-hint.png') });

      await page.getByTestId('chat-retry-tools-btn').click();
      await expect(page.getByTestId('chat-files-changed')).toContainText('hello.txt');
      expect(fs.readFileSync(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('Created with tools required!');
    } finally {
      await electronApp.close();
      mockServer.closeAllConnections?.();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  });
});
