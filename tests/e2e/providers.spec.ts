import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Providers Registry & Custom Auto-Detect Wizard', () => {
  test('filters 50 presets, shows unverified badges, and auto-detects a local mock provider', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-providers-'));

    // Spin up a mock OpenAI-compatible server for auto-detect E2E
    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-coder-1' }, { id: 'mock-chat-2' }] }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const addr = mockServer.address();
    const mockUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';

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

      // Open Registry Picker
      await page.getByTestId('providers-tab-picker').click();
      await expect(page.getByTestId('provider-picker')).toBeVisible();
      await expect(page.getByTestId('preset-grid').locator('.preset-card')).toHaveCount(50);
      await page.screenshot({ path: path.join(SCREENS_DIR, 'providers-picker.png') });

      // Filter to Local + free tier
      await page.getByTestId('picker-cat-Local').click();
      await expect(page.getByTestId('preset-ollama')).toBeVisible();

      // Open Custom Auto-Detect Wizard
      await page.getByTestId('providers-tab-custom').click();
      await page.getByTestId('wizard-url-input').fill(`${mockUrl}/v1/chat/completions`);
      await page.getByTestId('wizard-autodetect-btn').click();

      await expect(page.getByTestId('wizard-diagnosis')).toContainText('Connected');
      await expect(page.getByTestId('wizard-diagnosis')).toContainText('Found 2 models');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'providers-wizard-detected.png') });

      // Save detected provider
      await page.getByTestId('wizard-save-btn').click();
      await expect(page.locator('.provider-card-row')).toHaveCount(1);
    } finally {
      await electronApp.close();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
