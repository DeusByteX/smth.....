import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('NVIDIA & Provider Connection Fixes (E2E)', () => {
  test('resets key on preset switch, warns on sk- prefix for NVIDIA, auto-fixes 404 -> /v1, and adds models', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-nvidia-'));

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'meta/llama-3.3-70b-instruct', name: 'Llama 3.3 70B Instruct' },
              { id: 'nvidia/nemotron-4-340b', name: 'Nemotron 4 340B' },
            ],
          })
        );
        return;
      }
      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'ok' }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 page not found');
    });
    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const addr = mockServer.address();
    const mockBaseNoV1 = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';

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

      // Preset switching test: enter key on OpenAI, switch to NVIDIA -> key MUST be empty & URL is NVIDIA's
      await page.getByTestId('provider-key-input').fill('sk-openai-temp-key-123456');
      await page.getByTestId('providers-tab-picker').click();
      await page.getByTestId('preset-nvidia').click();

      await expect(page.getByTestId('provider-key-input')).toHaveValue('');
      await expect(page.getByTestId('provider-url-input')).toHaveValue('https://integrate.api.nvidia.com/v1');

      // Wrong key prefix warning on NVIDIA NIM (non-blocking)
      await page.getByTestId('provider-key-input').fill('sk-wrong-prefix-1234567890');
      await expect(page.getByTestId('key-prefix-warning')).toContainText(/OpenAI/i);
      await expect(page.getByTestId('key-prefix-warning')).toContainText(/nvapi-/i);
      await page.screenshot({ path: path.join(SCREENS_DIR, 'provider-fix-prefix-warning.png') });

      // Simulate missing /v1 against mock server -> auto-probe /v1 succeeds & offers Apply fix button
      await page.getByTestId('provider-url-input').fill(mockBaseNoV1);
      await page.getByTestId('provider-key-input').fill('nvapi-mock-valid-key-123456');
      await page.getByTestId('provider-advanced-toggle').click();
      await page.getByTestId('provider-manual-model-input').fill('meta/llama-3.3-70b-instruct');
      await page.getByTestId('provider-add-manual-btn').click();
      await page.getByTestId('provider-test-btn').click();

      await expect(page.getByTestId('provider-feedback')).toContainText('Connected');
      await expect(page.getByTestId('apply-url-fix-btn')).toBeVisible();
      await page.getByTestId('apply-url-fix-btn').click();
      await expect(page.getByTestId('provider-url-input')).toHaveValue(`${mockBaseNoV1}/v1`);

      // Fetch models & save
      await page.getByTestId('provider-fetch-models-btn').click();
      await expect(page.getByTestId('models-selected-count')).toContainText('1 of 2 selected');
      await page.getByTestId('models-select-all').click();
      await page.getByTestId('models-add-selected').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('2 added');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'provider-fix-nvidia-added.png') });
    } finally {
      await electronApp.close();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
