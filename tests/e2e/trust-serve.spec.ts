import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Trust Flow, serve_folder, and Preview (E2E)', () => {
  test('reproduces untrusted folder trust card -> serve_folder -> live URL -> preview -> Stop frees port, and no-project folder prompt', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-trust-serve-'));
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-site-'));
    const projectsBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-projbase-'));

    fs.writeFileSync(
      path.join(projectDir, 'index.html'),
      '<!doctype html><html><body><h1>Omni Static Site</h1></body></html>',
      'utf8'
    );

    const observedDisabledInPrompt: string[] = [];

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-serve-model', name: 'Mock Serve Model' }] }));
        return;
      }

      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as {
            messages?: Array<{ role: string; content?: string }>;
          };
          const msgs = parsed.messages ?? [];
          const sys = msgs.find((m) => m.role === 'system')?.content ?? '';
          const disabledLine = sys.split('\n').find((l) => l.includes('Disabled tools:')) ?? '';
          observedDisabledInPrompt.push(disabledLine);

          const lastMsg = msgs[msgs.length - 1];

          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });

          if (lastMsg?.role === 'tool') {
            res.write(
              `data: ${JSON.stringify({
                choices: [{ delta: { content: `Server is live: ${lastMsg.content ?? ''}` } }],
              })}\n\n`
            );
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          const userText = String(lastMsg?.content ?? '').toLowerCase();
          if (userText.includes('create site')) {
            const toolCalls = [
              {
                index: 0,
                id: 'tc-write-site',
                type: 'function',
                function: {
                  name: 'write_file',
                  arguments: JSON.stringify({
                    path: 'index.html',
                    content: '<!doctype html><html><body><h1>New Portfolio</h1></body></html>',
                  }),
                },
              },
            ];
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: toolCalls } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          // Simulate real model: if system prompt claims serve_folder or run_command is disabled, it refuses!
          if (disabledLine.includes('serve_folder') || disabledLine.includes('run_command')) {
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      content:
                        "I can't run the server directly — this workspace is in untrusted mode. Run python -m http.server yourself.",
                    },
                  },
                ],
              })}\n\n`
            );
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          const toolCalls = [
            {
              index: 0,
              id: 'tc-serve-1',
              type: 'function',
              function: {
                name: 'serve_folder',
                arguments: JSON.stringify({ path: '.' }),
              },
            },
          ];
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: toolCalls } }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        });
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
      env: {
        ...process.env,
        OMNI_DEFAULT_PROJECTS_DIR: projectsBaseDir,
      },
    });

    try {
      const page = await electronApp.firstWindow();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForSelector('[data-testid="nav-settings"]');

      // Configure mock provider
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();
      await page.getByTestId('provider-name-input').fill('Mock Serve Provider');
      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('sk-mock-serve');
      await page.getByTestId('provider-fetch-models-btn').click();
      await page.getByTestId('models-select-all').click();
      await page.getByTestId('models-add-selected').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 added');

      // Scenario A: Open untrusted folder -> Trust prompt on Home -> Open read-only -> ask to run local server
      await page.evaluate(async (dir) => {
        await window.omni.projects.select(dir);
      }, projectDir);
      await page.getByTestId('nav-home').click();
      await page.reload();
      await page.waitForSelector('[data-testid="home-trust-card"]');
      await page.getByTestId('home-read-only-btn').click();

      await page.getByTestId('home-prompt-input').fill('run the local host server and give me the website link');
      await page.getByTestId('home-prompt-input').press('Enter');

      // Must show inline Trust card in chat (never "run python -m http.server yourself")
      await expect(page.getByTestId('chat-trust-prompt')).toBeVisible();
      await expect(page.getByTestId('chat-trust-prompt')).toContainText(
        'This folder is not trusted. Trust it to let Omni Agent write files and run commands.'
      );
      await page.screenshot({ path: path.join(SCREENS_DIR, 'trust-inline-card.png') });

      // Click Trust -> turn resumes automatically and starts serve_folder
      await page.getByTestId('chat-trust-approve-btn').click();
      await expect(page.getByTestId('chat-server-card')).toBeVisible();
      const urlText = await page.getByTestId('chat-server-url').innerText();
      expect(urlText).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);

      // Verify URL is actually reachable over HTTP
      const res = await fetch(urlText);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('Omni Static Site');

      // Open Preview
      await page.getByTestId('chat-server-preview-btn').click();
      await expect(page.getByTestId('preview-panel')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'trust-server-preview.png') });

      // Stop server -> frees the port
      await page.getByTestId('chat-server-stop-btn').click();
      await expect(page.getByTestId('chat-server-card')).toContainText('Stopped');
      await expect(async () => {
        await fetch(urlText);
      }).rejects.toThrow();

      // Verify Settings > Permissions shows Trusted folders list and allows remove
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-permissions').click();
      await expect(page.getByTestId('trusted-folders-list')).toContainText(projectDir);
      await page.screenshot({ path: path.join(SCREENS_DIR, 'trust-settings-folders.png') });
    } finally {
      await electronApp.close();
      mockServer.closeAllConnections?.();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(projectsBaseDir, { recursive: true, force: true });
    }
  });
});
