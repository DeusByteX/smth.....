import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Step 2: Home, sidebar, projects, and settings', () => {
  test('renders clean empty states, saves profile & provider, toggles Full/Calm, manages chats', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-step2-'));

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

      const bodyText = await page.innerText('body');
      expect(bodyText).not.toMatch(/STEP\s*\d/i);
      expect(bodyText).not.toMatch(/\bslot\b/i);
      expect(bodyText).not.toMatch(/hermes/i);
      expect(bodyText).not.toMatch(/nous research/i);
      expect(bodyText).not.toMatch(/35\.7\.5/);

      await expect(page.getByTestId('topbar-project-btn')).toContainText('No project open');
      await expect(page.getByTestId('topbar-model-btn')).toContainText('No model configured');
      await expect(page.getByTestId('chats-empty')).toContainText('No chats yet');
      await expect(page.getByTestId('no-model-link')).toBeVisible();

      const fullShadow = await page
        .getByTestId('home-prompt-card')
        .evaluate((el) => getComputedStyle(el).boxShadow);
      expect(fullShadow).not.toBe('none');

      await page.getByTestId('nav-projects').click();
      await expect(page.getByTestId('projects-empty')).toContainText('No recent projects');

      await page.getByTestId('nav-settings').click();
      await page.getByTestId('input-general.profileName').fill('Alex');
      await page.getByTestId('settings-cat-appearance').click();
      await page.getByTestId('input-appearance.effectsMode').selectOption('calm');
      await expect(page.locator('html')).toHaveAttribute('data-effects', 'calm');

      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('providers-tab-picker').click();
      await page.getByTestId('preset-ollama').click();
      await page.getByTestId('provider-advanced-toggle').click();
      await page.getByTestId('provider-manual-model-input').fill('qwen2.5-coder:7b');
      await page.getByTestId('provider-add-manual-btn').click();
      await page.getByTestId('provider-save-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 added');

      await page.getByTestId('nav-home').click();
      await expect(page.getByTestId('home-greeting')).toContainText('Alex');
      await expect(page.getByTestId('topbar-model-btn')).toContainText(/qwen2\.5/i);

      const calmShadow = await page
        .getByTestId('home-prompt-card')
        .evaluate((el) => getComputedStyle(el).boxShadow);
      expect(calmShadow).toBe('none');

      await page.getByTestId('effects-full-btn').click();
      await expect(page.locator('html')).toHaveAttribute('data-effects', 'full');
      await page.getByTestId('quick-chip-explain').click();
      await expect(page.getByTestId('home-prompt-input')).toHaveValue(/Inspect the repository/i);

      await page.getByTestId('new-chat-btn').click();
      await expect(page.locator('.chat-row')).toHaveCount(1);
      await page.getByTestId('chat-search-input').fill('nonexistent-xyz');
      await expect(page.getByTestId('chats-empty')).toContainText('No matching chats');
      await page.getByTestId('chat-search-input').fill('');
      await expect(page.locator('.chat-row')).toHaveCount(1);
    } finally {
      await electronApp.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
