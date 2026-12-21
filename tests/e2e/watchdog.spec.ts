import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Watchdog Lifecycle, Details, Failover & Safe Retry (E2E)', () => {
  test('shows live waiting timer, Details lifecycle on stall, preserves partial text, and Retries without duplicate user message', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-watchdog-'));

    let mode: 'stall' | 'succeed' = 'stall';

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', name: 'Nemotron 120B' },
            ],
          })
        );
        return;
      }

      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });

          if (mode === 'stall') {
            setTimeout(() => {
              if (!res.writableEnded) {
                res.write('data: {"choices":[{"delta":{"content":"Partial before stall. "}}]}\n\n');
              }
            }, 350);
            return; // Stall mid-stream until idleGapMs fires
          }

          res.write('data: {"choices":[{"delta":{"content":"Completed after retry!"}}]}\n\n');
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
      await page.waitForSelector('[data-testid="nav-settings"]');

      // Configure provider with short idle-gap timeout (600ms) under Advanced
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('provider-name-input').fill('NVIDIA Mock');
      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('nvapi-mock-123');
      await page.getByTestId('provider-advanced-toggle').click();
      await page.getByTestId('provider-timeout-idle-gap').fill('600');
      await page.getByTestId('provider-fetch-models-btn').click();
      await page.getByTestId('models-select-all').click();
      await page.getByTestId('models-add-selected').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 added');

      // Send prompt -> live waiting timer -> stalls -> Details lifecycle + partial output + Continue/Retry
      await page.getByTestId('nav-home').click();
      await page.getByTestId('home-prompt-input').fill('explain nemotron');
      await page.getByTestId('home-prompt-input').press('Enter');

      await expect(page.getByTestId('chat-waiting-timer')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'watchdog-waiting.png') });

      await expect(page.getByTestId('chat-error-card')).toBeVisible({ timeout: 8000 });
      await expect(page.getByTestId('chat-messages')).toContainText('Partial before stall.');
      await expect(page.getByTestId('chat-error-card')).toContainText('stalled');
      await page.getByTestId('chat-error-details').click();
      await expect(page.getByTestId('chat-error-details')).toContainText('httpStatus: 200');
      await expect(page.getByTestId('chat-error-details')).toContainText('requestSentAt');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'watchdog-error-details.png') });

      // Retry without duplicating the user message
      mode = 'succeed';
      await page.getByTestId('chat-retry-btn').click();
      await expect(page.getByTestId('chat-messages')).toContainText('Completed after retry!');
      expect(await page.getByTestId('chat-msg-user').count()).toBe(1);
    } finally {
      await electronApp.close();
      mockServer.closeAllConnections?.();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
