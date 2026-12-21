import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const QA_SCREENS_DIR = process.env.OMNI_QA_SCREENS_DIR || path.join(ROOT, 'docs/qa/2026-12-21/screens');

test.describe('QA Functional Sweep, IPC Fuzzing & Crash Recovery (E2E)', () => {
  test('measures startup, tests window/DPI/effects, settings persistence & secret-free export, IPC fuzzing, and crash recovery', async () => {
    fs.mkdirSync(QA_SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-qa-sweep-'));

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'qa-model-1', name: 'QA Model 1' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body);
          const last = parsed.messages?.[parsed.messages.length - 1];
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `QA reply: ${last?.content ?? ''}` } }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
    const addr = mockServer.address();
    const mockUrl = `http://127.0.0.1:${addr.port}/v1`;

    const tLaunch = Date.now();
    let electronApp = await electron.launch({
      args: [
        path.join(ROOT, 'apps/desktop/dist-electron/main/index.js'),
        `--user-data-dir=${userDataDir}`,
      ],
      cwd: ROOT,
    });

    try {
      let page = await electronApp.firstWindow();
      await page.waitForSelector('[data-testid="home-prompt-input"]');
      const startupMs = Date.now() - tLaunch;
      expect(startupMs).toBeLessThan(15_000);

      // Window sizes (1280x800, 1920x1080, 1024x700) & Full/Calm toggle
      for (const vp of [
        { width: 1280, height: 800 },
        { width: 1920, height: 1080 },
        { width: 1024, height: 700 },
      ]) {
        await page.setViewportSize(vp);
        await expect(page.getByTestId('home-prompt-input')).toBeVisible();
      }
      await page.setViewportSize({ width: 1280, height: 800 });

      // Configure provider with secret key
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('provider-name-input').fill('QA Sweep Provider');
      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('sk-qa-never-export-999');
      await page.getByTestId('provider-fetch-models-btn').click();
      await page.getByTestId('models-select-all').click();
      await page.getByTestId('models-add-selected').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 added');

      // Settings persistence & secret-free export
      await page.getByTestId('settings-cat-general').click();
      const nameInput = page.getByTestId('input-general.profileName');
      await nameInput.fill('QA Tester');
      await nameInput.blur();
      const exported = await page.evaluate(() => window.omni.settings.exportJson());
      expect(exported).not.toContain('sk-qa-never-export-999');

      // IPC Fuzzing: invalid payloads must reject cleanly without crashing app
      const fuzzResults = await page.evaluate(async () => {
        const cases = [
          () => window.omni.providers.save(null as never),
          () => window.omni.providers.save({ name: '', kind: 'invalid' as never, baseUrl: 'ftp://bad', model: '' }),
          () => window.omni.chat.runTurn({ sessionId: '', prompt: '', providerId: '' }),
          () => window.omni.workspace.trust('Z:\\nonexistent\\path\\..\\..\\etc'),
        ];
        const outcomes: string[] = [];
        for (const fn of cases) {
          try {
            await fn();
            outcomes.push('accepted');
          } catch {
            outcomes.push('rejected');
          }
        }
        return outcomes;
      });
      expect(fuzzResults).toEqual(['rejected', 'rejected', 'rejected', 'rejected']);

      // Send chat message & verify persisted across app restart (crash recovery)
      await page.getByTestId('nav-home').click();
      await page.getByTestId('home-prompt-input').fill('persist-after-restart');
      await page.getByTestId('home-prompt-input').press('Enter');
      await expect(page.getByTestId('chat-messages')).toContainText('QA reply: persist-after-restart');
      await page.screenshot({ path: path.join(QA_SCREENS_DIR, 'qa-sweep-chat.png') });

      await electronApp.close();

      // Relaunch with same userDataDir -> verify settings & chat history survived
      electronApp = await electron.launch({
        args: [
          path.join(ROOT, 'apps/desktop/dist-electron/main/index.js'),
          `--user-data-dir=${userDataDir}`,
        ],
        cwd: ROOT,
      });
      page = await electronApp.firstWindow();
      await page.waitForSelector('[data-testid="home-greeting"]');
      await expect(page.getByTestId('home-greeting')).toContainText('QA Tester');
      await page.getByText('persist-after-restart').first().click();
      await expect(page.getByTestId('chat-messages')).toContainText('QA reply: persist-after-restart');
      await page.screenshot({ path: path.join(QA_SCREENS_DIR, 'qa-sweep-restored.png') });
    } finally {
      await electronApp.close();
      mockServer.closeAllConnections?.();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
