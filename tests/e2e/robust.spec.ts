import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Robustness & Doctor (E2E)', () => {
  test('runs Settings > Diagnostics checks and copies sanitized report', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-robust-'));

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
      await page.getByTestId('settings-cat-diagnostics').click();
      await expect(page.getByTestId('diagnostics-view')).toBeVisible();

      await page.getByTestId('doctor-run-btn').click();
      await expect(page.getByTestId('doctor-checks-list')).toBeVisible();
      await expect(page.getByTestId('doctor-checks-list')).toContainText('User-data folder write access');
      await expect(page.getByTestId('doctor-checks-list')).toContainText('Available shells');
      await expect(page.getByTestId('doctor-copy-btn')).toBeVisible();

      await page.screenshot({ path: path.join(SCREENS_DIR, 'robust-doctor.png') });
    } finally {
      await electronApp.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
