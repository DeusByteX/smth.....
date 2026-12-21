import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { classifyProviderError } from '../src/main/diagnosis';
import { testProviderConnection, verifyModelsAccess } from '../src/main/providers';

describe('Data-driven Provider Error Classifier (errorRules.json)', () => {
  it('classifies TokenRouter 403 insufficient_user_quota as no_credits (Needs credits), not unavailable', () => {
    const body = JSON.stringify({
      error: {
        message:
          'Insufficient balance for this model. Some gift credits may not apply. Check your balance or choose another model.',
        type: 'api_error',
        code: 'insufficient_user_quota',
      },
    });
    const res = classifyProviderError({ status: 403, body, providerId: 'tokenrouter' });
    expect(res.category).toBe('no_credits');
    expect(res.modelAccessStatus).toBe('needs-credits');
    expect(res.message).toContain("balance doesn't cover");
    expect(res.suggestion).toContain('Add credits');
  });

  it('classifies NVIDIA account 404 as model_not_enabled and DEGRADED 400 as model_degraded with masked IDs', () => {
    const res404 = classifyProviderError({
      status: 404,
      providerId: 'nvidia',
      body: JSON.stringify({
        status: 404,
        title: 'Not Found',
        detail: "Function '12345678-1234-1234-1234-1234567890ab': Not found for account 'acct-999'",
      }),
    });
    expect(res404.category).toBe('model_not_enabled');
    expect(res404.modelAccessStatus).toBe('unavailable');

    const resDegraded = classifyProviderError({
      status: 400,
      providerId: 'nvidia',
      body: JSON.stringify({
        status: 400,
        title: 'Bad Request',
        detail: "Function id '12345678-1234-1234-1234-1234567890ab': DEGRADED function cannot be invoked",
      }),
    });
    expect(resDegraded.category).toBe('model_degraded');
    expect(resDegraded.modelAccessStatus).toBe('slow');
  });

  it('classifies OpenAI insufficient_quota 429 as no_credits and invalid_api_key 401 as invalid_key', () => {
    const quota = classifyProviderError({
      status: 429,
      providerId: 'openai',
      body: JSON.stringify({
        error: {
          message: 'You exceeded your current quota, please check your plan and billing details.',
          type: 'insufficient_quota',
          code: 'insufficient_quota',
        },
      }),
    });
    expect(quota.category).toBe('no_credits');
    expect(quota.modelAccessStatus).toBe('needs-credits');

    const badKey = classifyProviderError({
      status: 401,
      providerId: 'openai',
      body: JSON.stringify({
        error: {
          message: 'Incorrect API key provided.',
          type: 'invalid_request_error',
          code: 'invalid_api_key',
        },
      }),
    });
    expect(badKey.category).toBe('invalid_key');
  });

  it('classifies Anthropic credit balance too low 400, OpenRouter 402, Google quota 429, and one-api gateway', () => {
    const anthropic = classifyProviderError({
      status: 400,
      providerId: 'anthropic',
      body: JSON.stringify({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Your credit balance is too low to access the Anthropic API.',
        },
      }),
    });
    expect(anthropic.category).toBe('no_credits');

    const openrouter = classifyProviderError({
      status: 402,
      providerId: 'openrouter',
      body: JSON.stringify({ error: { message: 'Payment required', code: 402 } }),
    });
    expect(openrouter.category).toBe('no_credits');

    const google = classifyProviderError({
      status: 429,
      providerId: 'google',
      body: JSON.stringify({
        error: {
          code: 429,
          message: 'Quota exceeded for quota metric GenerateContentRequestsPerMinute.',
          status: 'RESOURCE_EXHAUSTED',
        },
      }),
    });
    expect(google.category).toBe('rate_limited');
    expect(google.modelAccessStatus).toBe('rate-limited');

    const oneApi = classifyProviderError({
      status: 403,
      body: JSON.stringify({
        error: {
          message: 'insufficient quota',
          code: 'insufficient_user_quota',
          suffer: 'balance',
          org_id: 'org_secret_123',
        },
      }),
    });
    expect(oneApi.category).toBe('no_credits');
  });

  it('returns sanitized provider message + unrecognized notice + copyReportText for unknown errors', () => {
    const unknown = classifyProviderError({
      status: 418,
      body: JSON.stringify({
        error: {
          message: "Teapot refuses request req_abc123456 for account 'acct-777'.",
          code: 'custom_teapot_code',
        },
      }),
    });
    expect(unknown.category).toBe('unknown');
    expect(unknown.isUnknown).toBe(true);
    expect(unknown.message).toContain('Teapot refuses request');
    expect(unknown.message).not.toContain('acct-777');
    expect(unknown.suggestion).toContain('This error is not recognized by Omni-Code');
    expect(unknown.copyReportText).toContain('custom_teapot_code');
  });

  it('verifyModelsAccess classifies available, needs-credits, and unavailable separately and keeps provider connected', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [{ id: 'm-ok' }, { id: 'm-credits' }, { id: 'm-locked' }],
          })
        );
        return;
      }
      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as { model?: string };
          if (parsed.model === 'm-ok') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
            return;
          }
          if (parsed.model === 'm-credits') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                error: {
                  message: 'Insufficient balance for this model.',
                  type: 'api_error',
                  code: 'insufficient_user_quota',
                },
              })
            );
            return;
          }
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 404,
              detail: "Function '12345678-1234-1234-1234-1234567890ab': Not found for account 'acct-1'",
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}/v1` : '';
    try {
      const verify = await verifyModelsAccess({
        baseUrl,
        kind: 'custom',
        apiKey: 'sk-test-tokenrouter',
        models: ['m-ok', 'm-credits', 'm-locked'],
      });
      expect(verify.statuses['m-ok']).toBe('available');
      expect(verify.statuses['m-credits']).toBe('needs-credits');
      expect(verify.statuses['m-locked']).toBe('unavailable');
      expect(verify.summary).toBe('1 available, 1 need credits, 1 unavailable');

      // Test Connection on m-credits alone still keeps provider connected (models endpoint worked)
      const conn = await testProviderConnection({
        baseUrl,
        kind: 'custom',
        apiKey: 'sk-test-tokenrouter',
        model: 'm-credits',
      });
      expect(conn.steps?.models.ok).toBe(true);
      expect(conn.ok).toBe(true);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
