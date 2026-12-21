import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Settings System (Steps 1 & 2)', () => {
  test('renders unclipped Settings header, fixed window controls, search, modified markers, and Providers panel', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-settings-'));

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
      await page.waitForSelector('[data-testid="home-greeting"]');

      // Verify all three custom window control buttons are visible and inside the viewport
      const minimizeBox = await page.getByLabel('Minimize').boundingBox();
      const maximizeBox = await page.getByLabel('Maximize').boundingBox();
      const closeBox = await page.getByLabel('Close').boundingBox();
      expect(minimizeBox).not.toBeNull();
      expect(maximizeBox).not.toBeNull();
      expect(closeBox).not.toBeNull();
      expect((closeBox!.x + closeBox!.width) <= 1281).toBe(true);

      // Navigate to Settings
      await page.getByTestId('nav-settings').click();
      const heading = page.getByTestId('settings-heading');
      await expect(heading).toBeVisible();
      const headingBox = await heading.boundingBox();
      expect(headingBox).not.toBeNull();
      expect(headingBox!.y).toBeGreaterThanOrEqual(50);

      // General category: change Display name -> modified marker appears
      await page.getByTestId('input-general.profileName').fill('Alex');
      await expect(page.getByTestId('modified-general.profileName')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'settings-general.png') });

      // Cross-category search
      await page.getByTestId('settings-search-input').fill('glow');
      await expect(page.getByTestId('setting-appearance.effectsMode')).toBeVisible();
      await page.getByTestId('settings-search-input').fill('');

      // Appearance category: switch to Calm -> verify data-effects="calm" & flat prompt later
      await page.getByTestId('settings-cat-appearance').click();
      await page.getByTestId('input-appearance.effectsMode').selectOption('calm');
      await expect(page.locator('html')).toHaveAttribute('data-effects', 'calm');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'settings-appearance-calm.png') });

      // Providers panel: add Ollama preset via Registry picker, enter manual model under Advanced, save
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('providers-tab-picker').click();
      await page.getByTestId('preset-ollama').click();
      await page.getByTestId('provider-advanced-toggle').click();
      await page.getByTestId('provider-manual-model-input').fill('qwen2.5-coder:7b');
      await page.getByTestId('provider-add-manual-btn').click();
      await page.getByTestId('provider-save-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 added');
      await expect(page.locator('.provider-card-row')).toHaveCount(1);
      await page.screenshot({ path: path.join(SCREENS_DIR, 'settings-providers.png') });

      // Switch back to Home and verify live-applied settings (Alex greeting, Calm flat surface, model)
      await page.getByTestId('nav-home').click();
      await expect(page.getByTestId('home-greeting')).toContainText('Alex');
      await expect(page.getByTestId('topbar-model-btn')).toContainText(/qwen2\.5/i);
      const calmShadow = await page
        .getByTestId('home-prompt-card')
        .evaluate((el) => getComputedStyle(el).boxShadow);
      expect(calmShadow).toBe('none');

      // Switch back to Full mode for final Home verification
      await page.getByTestId('effects-full-btn').click();
      await expect(page.locator('html')).toHaveAttribute('data-effects', 'full');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'settings-home-after.png') });
    } finally {
      await electronApp.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
