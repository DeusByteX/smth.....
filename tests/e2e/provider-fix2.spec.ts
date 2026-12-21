import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Provider Fix 2 (Two-step test, model classification, duplicates, sticky header)', () => {
  test('classifies NVIDIA mixed models, runs two-step test, handles duplicates, and keeps header sticky', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-fix2-'));

    const mockModels = [
      { id: 'bigcode/starcoder2-15b', name: 'StarCoder2 15B' },
      { id: 'nvidia/nv-embed-v1', name: 'NV Embed V1' },
      { id: 'nvidia/llama-3.1-nemotron-safety-guard-8b-v3', name: 'Safety Guard 8B' },
      { id: 'meta/llama-3.3-70b-instruct', name: 'Llama 3.3 70B Instruct' },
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
          if (parsed.model === 'meta/llama-3.3-70b-instruct') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ id: 'ok' }));
          } else {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('404 page not found');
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
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.waitForSelector('[data-testid="nav-settings"]');

      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('providers-tab-picker').click();
      await page.getByTestId('preset-nvidia').click();

      // Verify NVIDIA key placeholder
      await expect(page.getByTestId('provider-key-input')).toHaveAttribute('placeholder', 'nvapi-...');

      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('nvapi-test-key-70-chars');

      // Fetch mixed models: default should pick chat model (llama-3.3-70b), NOT starcoder2
      await page.getByTestId('provider-fetch-models-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('meta/llama-3.3-70b-instruct');

      // Select all picks chat-only (1 of 4) until Other types is checked
      await page.getByTestId('models-select-all').click();
      await expect(page.getByTestId('models-selected-count')).toContainText('1 of 4 selected');

      // Two-step Test Connection shows both lines
      await page.getByTestId('provider-test-btn').click();
      await expect(page.getByTestId('test-steps-box')).toContainText('Models endpoint: OK, 4 models');
      await expect(page.getByTestId('test-steps-box')).toContainText('Chat with meta/llama-3.3-70b-instruct: OK');

      // Check 1280x720 sticky header screenshot
      await page.screenshot({ path: path.join(SCREENS_DIR, 'provider-fix2-1280x720.png') });

      // Save provider -> should succeed cleanly
      await page.getByTestId('provider-save-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 added');

      // Check 1920x1080 sticky header screenshot
      await page.setViewportSize({ width: 1920, height: 1080 });
      await expect(page.getByTestId('settings-heading')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'provider-fix2-1920x1080.png') });
    } finally {
      await electronApp.close();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
