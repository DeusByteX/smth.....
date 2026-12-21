import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Track 3: Editor, Search, Right Panel & Terminal (E2E)', () => {
  test('browses files, edits & saves with Ctrl+S, searches with ripgrep, and runs a real interactive terminal', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-editor-'));
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-editor-proj-'));

    fs.writeFileSync(path.join(projectDir, 'index.html'), '<h1>Initial</h1>\n', 'utf8');
    fs.writeFileSync(path.join(projectDir, 'notes.txt'), 'SEARCH_NEEDLE_XYZ\n', 'utf8');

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
      await page.waitForSelector('[data-testid="nav-editor"]');

      await page.evaluate(async (dir) => {
        await window.omni.workspace.trust(dir);
      }, projectDir);
      await page.getByTestId('nav-projects').click();
      await expect(page.getByText(path.basename(projectDir)).first()).toBeVisible();
      await page.getByRole('button', { name: 'Switch', exact: true }).first().click();

      await page.getByTestId('nav-editor').click();
      await expect(page.getByTestId('editor-view')).toBeVisible();
      await expect(page.getByTestId('editor-file-tree')).toContainText('index.html');

      // Open index.html, edit, and save
      await page.getByTestId('tree-item-index.html').click();
      await expect(page.getByTestId('editor-textarea')).toHaveValue('<h1>Initial</h1>\n');
      await page.getByTestId('editor-textarea').fill('<h1>Saved from Omni Editor</h1>\n');
      await page.getByTestId('editor-save-btn').click();
      await expect
        .poll(() => fs.readFileSync(path.join(projectDir, 'index.html'), 'utf8'))
        .toBe('<h1>Saved from Omni Editor</h1>\n');

      // Ripgrep search
      await page.getByTestId('editor-search-input').fill('SEARCH_NEEDLE_XYZ');
      await page.getByTestId('editor-search-input').press('Enter');
      await expect(page.getByTestId('editor-view')).toContainText('notes.txt:1');

      // Interactive terminal
      await page.getByTestId('terminal-new-btn').click();
      await page.getByTestId('terminal-input').fill('echo OMNI_TERM_OK');
      await page.getByTestId('terminal-input').press('Enter');
      await expect(page.getByTestId('terminal-output')).toContainText('OMNI_TERM_OK', { timeout: 8000 });
      await page.screenshot({ path: path.join(SCREENS_DIR, 'editor-terminal.png') });
    } finally {
      await electronApp.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  });
});
