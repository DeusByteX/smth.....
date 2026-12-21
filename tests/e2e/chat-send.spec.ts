import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Chat Send Flow & "wsp" Bug Reproduction (E2E)', () => {
  test('switches from Home to Chat on "wsp", streams reply, queues while running, stops on Esc, and shows Retry on error', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-chat-a-'));

    let requestCount = 0;
    let failRemaining = 0;

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-chat-model', name: 'Mock Chat' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        requestCount += 1;
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          if (failRemaining > 0) {
            failRemaining -= 1;
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'Mock server 500 failure' } }));
            return;
          }

          const parsed = JSON.parse(body) as { messages?: Array<{ role: string; content: string }> };
          const lastUser = [...(parsed.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '';

          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });

          if (lastUser === 'wsp') {
            res.write('data: {"choices":[{"delta":{"content":"Hey! "}}]}\n\n');
            setTimeout(() => {
              if (!res.writableEnded) {
                res.write('data: {"choices":[{"delta":{"content":"Ready to help."}}]}\n\n');
                res.write('data: [DONE]\n\n');
                res.end();
              }
            }, 80);
            return;
          }

          if (lastUser.includes('slow-turn')) {
            res.write('data: {"choices":[{"delta":{"content":"Partial start... "}}]}\n\n');
            const timer = setTimeout(() => {
              if (!res.writableEnded) {
                res.write('data: {"choices":[{"delta":{"content":"done"}}]}\n\n');
                res.write('data: [DONE]\n\n');
                res.end();
              }
            }, 1200);
            res.on('close', () => {
              if (!res.writableFinished) clearTimeout(timer);
            });
            return;
          }

          res.write(`data: {"choices":[{"delta":{"content":"Echo: ${lastUser}"}}]}\n\n`);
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
    });

    try {
      const page = await electronApp.firstWindow();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForSelector('[data-testid="home-prompt-input"]');

      // Configure mock provider
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('provider-name-input').fill('Mock Chat Provider');
      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('sk-mock-key-12345');
      await page.getByTestId('provider-advanced-toggle').click();
      await page.getByTestId('provider-manual-model-input').fill('mock-chat-model');
      await page.getByTestId('provider-add-manual-btn').click();
      await page.getByTestId('provider-save-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 added');

      // Back to Home -> type "wsp" and send
      await page.getByTestId('nav-home').click();
      await page.getByTestId('home-prompt-input').fill('wsp');
      await page.getByTestId('home-prompt-input').press('Enter');

      // Must switch to Chat view, show user message "wsp", and stream "Hey! Ready to help."
      await expect(page.getByTestId('chat-view')).toBeVisible();
      await expect(page.getByTestId('chat-messages')).toContainText('wsp');
      await expect(page.getByTestId('chat-messages')).toContainText('Hey! Ready to help.');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat-wsp-fixed.png') });

      // Shift+Enter inserts newline, whitespace-only does nothing
      const chatInput = page.getByTestId('chat-input');
      await chatInput.fill('line1');
      await chatInput.press('Shift+Enter');
      await chatInput.type('line2');
      await expect(chatInput).toHaveValue('line1\nline2');
      await chatInput.fill('   ');
      await chatInput.press('Enter');
      await expect(chatInput).toHaveValue('   ');

      // Queueing while running + Stop via Esc
      await chatInput.fill('slow-turn');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-stop-btn')).toBeVisible();

      // Type and queue a message while slow-turn is running
      await chatInput.fill('queued-msg');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-queued-list')).toContainText('queued-msg');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat-streaming-queued.png') });

      // Wait for both turns to complete
      await expect(page.getByTestId('chat-messages')).toContainText('Echo: queued-msg', { timeout: 5000 });

      // Interrupt mid-stream with Esc -> keeps partial output & marks interrupted
      await chatInput.fill('slow-turn interrupt me');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-streaming')).toContainText('Partial start...');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('chat-messages')).toContainText('interrupted');

      // Error message with Retry & Switch model buttons (2 failures to exhaust 1 transient retry)
      failRemaining = 2;
      await chatInput.fill('trigger-error');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-error-card')).toBeVisible();
      await expect(page.getByTestId('chat-retry-btn')).toBeVisible();
      await expect(page.getByTestId('chat-switch-model-btn')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat-error-retry.png') });

      // Retry succeeds
      await page.getByTestId('chat-retry-btn').click();
      await expect(page.getByTestId('chat-messages')).toContainText('Echo: trigger-error');
      expect(requestCount).toBeGreaterThanOrEqual(4);
    } finally {
      await electronApp.close();
      mockServer.closeAllConnections?.();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
