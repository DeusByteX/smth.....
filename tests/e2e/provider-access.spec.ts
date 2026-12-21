import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Provider Access & Verify Access (E2E)', () => {
  test('classifies account 404 as unavailable, hides it, restores via Unavailable filter, and selects available models', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-access-'));

    const mockModels = [
      { id: 'vendor/dead-model', name: 'Dead Account Model' },
      { id: 'vendor/working-chat', name: 'Working Chat Model' },
      { id: 'vendor/rate-limited', name: 'Rate Limited Model' },
    ];

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: mockModels }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as { model?: string };
          if (parsed.model === 'vendor/working-chat') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ id: 'ok' }));
          } else if (parsed.model === 'vendor/rate-limited') {
            res.writeHead(429, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'rate limited' }));
          } else {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                status: 404,
                title: 'Not Found',
                detail: "Function '11111111-2222-3333-4444-555555555555': Not found for account 'acct-secret-99'",
              })
            );
          }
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

      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('providers-tab-picker').click();
      await page.getByTestId('preset-nvidia').click();

      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('nvapi-test-key-70');
      await page.getByTestId('provider-fetch-models-btn').click();
      await expect(page.getByTestId('models-check-list').locator('.model-check-row')).toHaveCount(3);

      // Run Verify access
      await page.getByTestId('verify-access-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 available, 1 unavailable');

      // Unavailable model is hidden by default -> only 2 rows visible
      await expect(page.getByTestId('models-check-list').locator('.model-check-row')).toHaveCount(2);
      await page.screenshot({ path: path.join(SCREENS_DIR, 'provider-access-hidden.png') });

      // Restore via Unavailable filter -> all 3 rows visible with lock badge
      await page.getByTestId('models-show-unavailable').check();
      await expect(page.getByTestId('models-check-list').locator('.model-check-row')).toHaveCount(3);

      // Select available picks only the working model
      await page.getByTestId('add-available-btn').click();
      await expect(page.getByTestId('models-selected-count')).toContainText('1 of 3 selected');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'provider-access-verified.png') });
    } finally {
      await electronApp.close();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
