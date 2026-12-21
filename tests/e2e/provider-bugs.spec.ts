import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Provider Bug Fixes (E2E)', () => {
  test('fetches 1200 paginated models, selects all, adds all 1200, and hides Model ID under Advanced', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-bugs-'));

    const total = 1200;
    const pageSize = 500;
    const mockServer = http.createServer((req, res) => {
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (parsed.pathname === '/v1/models') {
        const offset = Number(parsed.searchParams.get('after') ?? '0');
        const end = Math.min(offset + pageSize, total);
        const data = [];
        for (let i = offset; i < end; i++) {
          data.push({
            id: `vendor/model-${String(i).padStart(4, '0')}`,
            name: `Mock Model ${i}`,
          });
        }
        const hasMore = end < total;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data,
            has_more: hasMore,
            last_id: hasMore ? String(end) : undefined,
          })
        );
        return;
      }
      if (parsed.pathname === '/v1/chat/completions') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: { message: 'Invalid JWT serialization: Missing dot delimiter(s)' },
          })
        );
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

      // Model ID input must NOT be visible on main screen until Advanced is opened
      await expect(page.getByTestId('provider-manual-model-input')).toHaveCount(0);

      await page.getByTestId('provider-name-input').fill('Mock 1200');
      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('sk-no-dots-test-key');

      // Fetch 1200 paginated models
      await page.getByTestId('provider-fetch-models-btn').click();
      await expect(page.getByTestId('models-selected-count')).toContainText('0 of 1200 selected');

      // Select all selects ALL 1200, not just the 100 rendered rows
      await page.getByTestId('models-select-all').click();
      await expect(page.getByTestId('models-selected-count')).toContainText('1200 of 1200 selected');

      // Add selected saves all 1200 in one SQLite transaction
      await page.getByTestId('models-add-selected').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1200 added');
      await expect(page.locator('.provider-card-row')).toContainText('1200 models');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'providers-1200-models.png') });

      // Test Connection hitting 401 Invalid JWT serialization -> friendly diagnosis + Details
      await page.getByTestId('provider-test-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText(
        /key type or base URL/i
      );
      await expect(page.getByTestId('provider-feedback')).not.toContainText('{"error"');
      await page.getByRole('button', { name: 'Details' }).click();
      await expect(page.locator('.details-box')).toContainText('containsDots: false');
      await expect(page.locator('.details-box')).toContainText('prefixShape: sk-***');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'providers-401-jwt-diagnosis.png') });
    } finally {
      await electronApp.close();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
