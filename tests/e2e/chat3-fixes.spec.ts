import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const ROOT = path.resolve(__dirname, '../..');
const SCREENS_DIR = path.join(ROOT, 'docs/screens');

test.describe('Chat3 Fixes: Markdown, Process Card, Unverified Link Guard & Failover Header (E2E)', () => {
  test('guards unverified localhost links, renders markdown + full process card, survives failover, and updates header model', async () => {
    fs.mkdirSync(SCREENS_DIR, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-chat3-'));
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-e2e-chat3-proj-'));
    fs.writeFileSync(path.join(projectDir, 'index.html'), '<h1>Chat3 Live Site</h1>', 'utf8');

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat' },
              { id: 'nvidia/llama-3.3-70b', name: 'Llama 3.3 70B' },
            ],
          })
        );
        return;
      }

      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as {
            model?: string;
            messages?: Array<{ role: string; content?: string }>;
          };
          const msgs = parsed.messages ?? [];
          const last = msgs[msgs.length - 1];
          const text = String(last?.content ?? '');

          // Failover scenario: deepseek returns 429, nvidia succeeds
          if (text.includes('failover-test') && parsed.model === 'deepseek/deepseek-chat') {
            res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '5' });
            res.end(JSON.stringify({ error: { message: 'Rate limit exceeded' } }));
            return;
          }

          res.writeHead(200, { 'Content-Type': 'text/event-stream' });

          if (last?.role === 'tool') {
            const reply = `The server is ready.\n\n**Status**: \`running\`\n\n- Visit [Local Site](http://127.0.0.1:8000)`;
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          if (text.includes('unverified-claim')) {
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      content: 'Your site is already being hosted locally at http://127.0.0.1:63996',
                    },
                  },
                ],
              })}\n\n`
            );
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          if (text.includes('start-server')) {
            const tc = [
              {
                index: 0,
                id: 'tc-serve',
                type: 'function',
                function: { name: 'serve_folder', arguments: '{"path":"."}' },
              },
            ];
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Starting server.' } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: tc } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          res.write(
            `data: ${JSON.stringify({
              choices: [{ delta: { content: `Answered by ${parsed.model}` } }],
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((r) => mockServer.listen(0, '127.0.0.1', r));
    const addr = mockServer.address();
    const mockUrl = `http://127.0.0.1:${addr.port}/v1`;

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

      // Configure two providers (Primary DeepSeek + Fallback NVIDIA)
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('settings-cat-providers').click();

      await page.getByTestId('provider-name-input').fill('DeepSeek Mock');
      await page.getByTestId('provider-url-input').fill(mockUrl);
      await page.getByTestId('provider-key-input').fill('sk-ds-123');
      await page.getByTestId('provider-advanced-toggle').click();
      await page.getByTestId('provider-manual-model-input').fill('deepseek/deepseek-chat');
      await page.getByTestId('provider-add-manual-btn').click();
      await page.getByTestId('provider-save-btn').click();
      await expect(page.getByTestId('provider-feedback')).toContainText('1 added.');

      // Add second provider for fallback
      await page.evaluate(async ({ url }) => {
        await window.omni.providers.save({
          name: 'NVIDIA Fallback',
          kind: 'openai',
          baseUrl: url,
          apiKey: 'nvapi-fb-123',
          model: 'nvidia/llama-3.3-70b',
          models: ['nvidia/llama-3.3-70b'],
          enabled: true,
        });
      }, { url: mockUrl });
      await page.reload();
      await page.waitForSelector('[data-testid="nav-home"]');

      // Trust project
      await page.evaluate(async (dir) => {
        await window.omni.workspace.trust(dir);
      }, projectDir);

      // 1. Unverified link guard
      await page.getByTestId('nav-home').click();
      await page.getByTestId('home-prompt-input').fill('unverified-claim');
      await page.getByTestId('home-prompt-input').press('Enter');
      await expect(page.getByTestId('chat-unverified-link')).toBeVisible();
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat3-unverified-link.png') });

      // 2. Serve folder + Markdown rendering + Process card controls
      const chatInput = page.getByTestId('chat-input');
      await chatInput.fill('start-server');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-server-card')).toBeVisible();
      await expect(page.getByTestId('chat-server-card')).toContainText('Running');
      await expect(page.getByTestId('chat-server-copy-btn')).toBeVisible();
      await expect(page.getByTestId('chat-server-logs-btn')).toBeVisible();
      await expect(page.getByTestId('chat-server-restart-btn')).toBeVisible();
      await expect(page.getByTestId('chat-messages')).not.toContainText('**Status**');
      await expect(page.locator('[data-testid="chat-messages"] strong')).toContainText('Status');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat3-markdown-and-process.png') });

      // 3. Failover updates header & shows Fallback active + system line
      await chatInput.fill('failover-test');
      await chatInput.press('Enter');
      await expect(page.getByTestId('chat-failover-notice')).toBeVisible();
      await expect(page.getByTestId('chat-fallback-badge')).toContainText('Fallback active');
      await expect(page.getByTestId('chat-server-card')).toContainText('Running');
      await page.screenshot({ path: path.join(SCREENS_DIR, 'chat3-failover-header.png') });

      // Stop server -> flips to Stopped + chat system line
      await page.getByTestId('chat-server-stop-btn').click();
      await expect(page.getByTestId('chat-server-card')).toContainText('Stopped');
    } finally {
      await electronApp.close();
      mockServer.closeAllConnections?.();
      await new Promise<void>((r) => mockServer.close(() => r()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  });
});
