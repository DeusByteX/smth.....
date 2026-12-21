import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Models Hub & Quick Switcher (E2E)', () => {
  test('opens quick switcher via Ctrl+K M, favorites a model, toggles cards/table view', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-hub-'));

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
      await page.waitForSelector('[data-testid="nav-models"]');

      // Add a provider with 3 models via Settings > Advanced
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('providers-tab-picker').click();
      await page.getByTestId('preset-ollama').click();
      await page.getByTestId('provider-advanced-toggle').click();
      await page.getByTestId('provider-manual-model-input').fill('qwen2.5-coder:7b');
      await page.getByTestId('provider-add-manual-btn').click();
      await page.getByTestId('provider-manual-model-input').fill('deepseek-r1:8b');
      await page.getByTestId('provider-add-manual-btn').click();
      await page.getByTestId('provider-manual-model-input').fill('llama3.2:3b');
      await page.getByTestId('provider-add-manual-btn').click();
      await page.getByTestId('provider-save-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('3 added');

      // Open quick switcher via Ctrl+K M chord
      await page.getByTestId('nav-home').click();
      await page.keyboard.press('Control+k');
      await page.keyboard.press('m');
      await expect(page.getByTestId('quick-switcher-popover')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'models-quick-switcher.png') });

      // Navigate to Models Hub via link inside popover
      await page.getByTestId('open-models-hub-link').click();
      await expect(page.getByTestId('models-hub-page')).toBeVisible();
      await expect(page.getByTestId('hub-cards-grid').locator('.hub-model-card')).toHaveCount(3);

      // Favorite deepseek-r1:8b
      await page.getByTestId('fav-deepseek-r1:8b').click();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'models-hub-cards.png') });

      // Switch to Table view
      await page.getByTestId('hub-view-table').click();
      await expect(page.getByTestId('hub-table')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'models-hub-table.png') });
    } finally {
      await electronApp.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
