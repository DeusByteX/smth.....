import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Skills Steps 2, 4 & 5: Built-in Skills, Hermes Import & Full UI (E2E)', () => {
  test('lists 13 built-in coding skills, imports Hermes fixture with compatibility report, and creates a custom skill', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-skills-full-'));
    const hermesSrcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-hermes-src-'));

    fs.writeFileSync(
      path.join(hermesSrcDir, 'SKILL.md'),
      [
        '---',
        'name: hermes-fixture',
        'description: Hermes compatibility fixture',
        'version: 1.0.0',
        'license: MIT',
        'tools: [terminal, file_read, todo]',
        '---',
        '# Hermes Fixture',
        'Use terminal and file_read. Config at ~/.hermes/config.yaml.',
      ].join('\n'),
      'utf8'
    );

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
      await page.getByTestId('settings-cat-skills').click();

      // Built-in coding skills loaded
      await expect(page.getByTestId('skills-list')).toContainText('coding-workflow');
      await expect(page.getByTestId('skills-list')).toContainText('debugging');
      await expect(page.getByTestId('skills-list')).toContainText('write-tests');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'skills-full-panel.png') });

      // Import Hermes fixture
      await page.getByTestId('skills-import-input').fill(hermesSrcDir);
      await page.getByTestId('skills-import-btn').click();
      await expect(page.getByTestId('skill-review-panel')).toBeVisible();
      await expect(page.getByTestId('skill-compat-report')).toContainText('terminal -> run_command');
      await expect(page.getByTestId('skill-compat-report')).toContainText('~/.hermes/config.yaml');
      await expect(page.getByTestId('skill-enable-btn')).toContainText('Enable anyway');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'skills-hermes-import.png') });

      await page.getByTestId('skill-enable-btn').click();
      await expect(page.getByTestId('skills-list')).toContainText('hermes-fixture');

      // Create custom skill
      await page.getByTestId('skills-create-btn').click();
      await expect(page.getByTestId('skills-create-editor')).toBeVisible();
      await page.getByTestId('skills-save-new-btn').click();
      await expect(page.getByTestId('skills-list')).toContainText('custom-skill');
    } finally {
      await electronApp.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(hermesSrcDir, { recursive: true, force: true });
    }
  });
});
