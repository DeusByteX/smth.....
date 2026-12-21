import { checkKeyPrefixMismatch } from '../shared/keyHints';

export { checkKeyPrefixMismatch };

import type { ModelAccessStatus } from '../shared/desktopTypes';
import errorRulesData from '../providers/errorRules.json';

export type ErrorCategory =
  | 'invalid_key'
  | 'no_credits'
  | 'rate_limited'
  | 'model_not_found'
  | 'model_not_enabled'
  | 'model_degraded'
  | 'context_too_long'
  | 'content_filtered'
  | 'bad_request'
  | 'provider_down'
  | 'region_blocked'
  | 'auth_scope'
  | 'unknown';

interface ErrorRule {
  id: string;
  provider?: string;
  statuses?: number[];
  codes?: string[];
  types?: string[];
  params?: string[];
  messagePatterns?: string[];
  category: ErrorCategory;
  message: string;
  suggestion: string;
}

export interface ClassifiedProviderError {
  category: ErrorCategory;
  modelAccessStatus: ModelAccessStatus;
  message: string;
  suggestion: string;
  billingUrl?: string;
  isUnknown: boolean;
  copyReportText?: string;
  ruleId?: string;
}

function extractErrorFields(rawBody: string): {
  code: string;
  type: string;
  param: string;
  message: string;
} {
  if (!rawBody) return { code: '', type: '', param: '', message: '' };
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    const inner = (parsed.error && typeof parsed.error === 'object' ? parsed.error : parsed) as Record<string, unknown>;
    const code = String(inner.code ?? parsed.code ?? '').trim();
    const type = String(inner.type ?? parsed.type ?? '').trim();
    const param = String(inner.param ?? parsed.param ?? '').trim();
    const message = String(inner.message ?? parsed.detail ?? parsed.message ?? parsed.title ?? '').trim();
    return { code, type, param, message };
  } catch {
    return { code: '', type: '', param: '', message: rawBody.trim().slice(0, 240) };
  }
}

function categoryToAccessStatus(category: ErrorCategory): ModelAccessStatus {
  switch (category) {
    case 'no_credits':
      return 'needs-credits';
    case 'rate_limited':
      return 'rate-limited';
    case 'model_degraded':
      return 'slow';
    case 'model_not_enabled':
    case 'model_not_found':
      return 'unavailable';
    default:
      return 'unknown';
  }
}

export function classifyProviderError(input: {
  status?: number;
  body?: string;
  contentType?: string;
  providerId?: string;
}): ClassifiedProviderError {
  const rawBody = input.body ?? '';
  const sanitizedBody = maskSensitiveIds(rawBody);
  const fields = extractErrorFields(sanitizedBody);
  const normCode = fields.code.toLowerCase();
  const normType = fields.type.toLowerCase();
  const normParam = fields.param.toLowerCase();
  const normMsg = `${fields.message} ${sanitizedBody}`.toLowerCase();
  const providerKey = (input.providerId ?? '').toLowerCase();
  const billingUrls = (errorRulesData.billingUrls ?? {}) as Record<string, string>;
  const billingUrl = providerKey ? billingUrls[providerKey] : undefined;

  const rules = (errorRulesData.rules ?? []) as ErrorRule[];
  const ordered = [
    ...rules.filter((r) => r.provider && r.provider.toLowerCase() === providerKey),
    ...rules.filter((r) => !r.provider),
  ];

  for (const rule of ordered) {
    if (rule.statuses && (!input.status || !rule.statuses.includes(input.status))) {
      // Allow code/message-based rules without strict status if status wasn't matched? Only when statuses is specified, require match.
      continue;
    }
    const codeMatch = rule.codes ? rule.codes.some((c) => c.toLowerCase() === normCode) : false;
    const typeMatch = rule.types ? rule.types.some((t) => t.toLowerCase() === normType) : false;
    const paramMatch = rule.params ? rule.params.some((p) => p.toLowerCase() === normParam) : false;
    const msgMatch = rule.messagePatterns
      ? rule.messagePatterns.some((pat) => normMsg.includes(pat.toLowerCase()))
      : false;

    const hasFieldCriteria = Boolean(rule.codes || rule.types || rule.params || rule.messagePatterns);
    if (!hasFieldCriteria || codeMatch || typeMatch || paramMatch || msgMatch) {
      return {
        category: rule.category,
        modelAccessStatus: categoryToAccessStatus(rule.category),
        message: rule.message,
        suggestion: rule.suggestion,
        billingUrl,
        isUnknown: false,
        ruleId: rule.id,
      };
    }
  }

  const cleanMsg = maskSensitiveIds(fields.message || `HTTP ${input.status ?? 'error'}`).replace(/\s+/g, ' ').trim();
  const report = JSON.stringify(
    {
      provider: input.providerId ?? 'unknown',
      status: input.status,
      code: fields.code || undefined,
      type: fields.type || undefined,
      body: sanitizedBody.slice(0, 600),
    },
    null,
    2
  );

  return {
    category: 'unknown',
    modelAccessStatus: 'unknown',
    message: cleanMsg || 'The provider returned an unrecognized error.',
    suggestion: 'This error is not recognized by Omni-Code. Copy the report to add a rule.',
    billingUrl,
    isUnknown: true,
    copyReportText: report,
  };
}

export interface RequestAttemptLog {
  attempt: number;
  method: string;
  url: string;
  headerNames: string[];
  status?: number;
  elapsedMs: number;
  error?: string;
}

export type DiagnosisCause =
  | 'bad-request'
  | 'jwt-mismatch'
  | 'auth-rejected'
  | 'billing'
  | 'permission'
  | 'not-found'
  | 'method-not-allowed'
  | 'timeout'
  | 'payload-too-large'
  | 'unprocessable'
  | 'rate-limit'
  | 'server-error'
  | 'dns'
  | 'connection-refused'
  | 'tls'
  | 'proxy'
  | 'offline'
  | 'html-response'
  | 'network'
  | 'unknown';

export interface DiagnosisResult {
  cause: DiagnosisCause;
  message: string;
  suggestion: string;
  canAutoFix: boolean;
}

const STRIP_SUFFIXES = [
  /\/chat\/completions\/?$/i,
  /\/completions\/?$/i,
  /\/messages\/?$/i,
  /\/models\/?$/i,
];

export function normalizeProviderUrl(raw: string): string {
  let text = raw.trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) {
    text = `https://${text}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return text.replace(/\/+$/, '');
  }

  let pathname = parsed.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  // Strip pasted endpoint suffixes
  for (const rx of STRIP_SUFFIXES) {
    if (rx.test(pathname)) {
      pathname = pathname.replace(rx, '');
      break;
    }
  }
  // Collapse accidental double /v1 segments (e.g. /v1/v1 -> /v1)
  pathname = pathname.replace(/(\/v1)+$/i, '/v1').replace(/\/+$/, '');
  return `${parsed.origin}${pathname}`;
}

export function buildUrlVariants(normalizedBase: string): string[] {
  const clean = normalizeProviderUrl(normalizedBase);
  if (!clean) return [];
  const variants: string[] = [clean];
  if (/\/v1$/i.test(clean)) {
    const withoutV1 = clean.replace(/\/v1$/i, '');
    if (withoutV1 && !variants.includes(withoutV1)) variants.push(withoutV1);
  } else {
    variants.push(`${clean}/v1`);
  }
  return variants;
}

export function sanitizeApiKeyStrict(raw?: string): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // zero-width chars
    .replace(/[\r\n]/g, '') // line breaks
    .trim();

  for (let i = 0; i < 2; i++) {
    if (
      (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'"))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    cleaned = cleaned.replace(/^Bearer\s+/i, '').trim();
  }
  return cleaned || undefined;
}

export function inspectKeyShape(key?: string): {
  keyLength: number;
  containsDots: boolean;
  prefixShape: string;
} {
  if (!key) {
    return { keyLength: 0, containsDots: false, prefixShape: 'none' };
  }
  const prefixes = ['sk-ant-', 'sk-or-', 'sk-proj-', 'sk-', 'nvapi-', 'gsk_', 'AIza', 'xai-', 'hf_', 'github_pat_', 'ghp_'];
  const matched = prefixes.find((p) => key.startsWith(p));
  const prefixShape = matched ? `${matched}***` : key.length >= 4 ? `${key.slice(0, 2)}***` : '***';
  return {
    keyLength: key.length,
    containsDots: key.includes('.'),
    prefixShape,
  };
}

export function maskUrlQuery(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    for (const k of Array.from(u.searchParams.keys())) {
      u.searchParams.set(k, '***');
    }
    return u.toString();
  } catch {
    return rawUrl.replace(/([?&][^=]+)=[^&]+/g, '$1=***');
  }
}

export function diagnoseProviderError(input: {
  status?: number;
  body?: string;
  contentType?: string;
  networkError?: string;
  attempts: RequestAttemptLog[];
}): DiagnosisResult {
  const status = input.status;
  const body = (input.body ?? '').toLowerCase();
  const contentType = (input.contentType ?? '').toLowerCase();
  const net = (input.networkError ?? '').toLowerCase();

  if (net) {
    if (net.includes('enotfound') || net.includes('dns')) {
      return {
        cause: 'dns',
        message: 'Could not resolve the provider hostname (DNS failure).',
        suggestion: 'Check the base URL spelling and your internet connection.',
        canAutoFix: false,
      };
    }
    if (net.includes('econnrefused')) {
      return {
        cause: 'connection-refused',
        message: 'Connection was refused by the server.',
        suggestion: 'Make sure your local server is running and the port matches the base URL.',
        canAutoFix: false,
      };
    }
    if (net.includes('self_signed') || net.includes('cert') || net.includes('tls') || net.includes('ssl')) {
      return {
        cause: 'tls',
        message: 'TLS/SSL certificate verification failed.',
        suggestion: 'Check the server certificate or system clock before retrying.',
        canAutoFix: false,
      };
    }
    if (net.includes('proxy')) {
      return {
        cause: 'proxy',
        message: 'Proxy error while connecting to the provider.',
        suggestion: 'Verify your proxy configuration or bypass proxy for local endpoints.',
        canAutoFix: false,
      };
    }
    if (net.includes('abort') || net.includes('timeout')) {
      return {
        cause: 'timeout',
        message: 'The request timed out waiting for the provider.',
        suggestion: 'Check that the endpoint is reachable and not overloaded.',
        canAutoFix: false,
      };
    }
    if (net.includes('offline')) {
      return {
        cause: 'offline',
        message: 'Offline mode is enabled and blocked this request.',
        suggestion: 'Use a local model server or turn off offline mode.',
        canAutoFix: false,
      };
    }
    return {
      cause: 'network',
      message: 'Could not reach the provider over the network.',
      suggestion: 'Check your network connection, firewall, and base URL.',
      canAutoFix: false,
    };
  }

  if (contentType.includes('text/html') || body.includes('<html') || body.includes('<!doctype html')) {
    return {
      cause: 'html-response',
      message: 'The server returned an HTML web page instead of an API response.',
      suggestion: 'Verify the base URL points to the API endpoint (not a website or login page).',
      canAutoFix: false,
    };
  }

  if (body.includes('jwt') || body.includes('dot delimiter') || body.includes('token format')) {
    return {
      cause: 'jwt-mismatch',
      message: 'The key type or base URL probably does not match this provider.',
      suggestion: 'Check that your API key belongs to this provider and verify the base URL.',
      canAutoFix: false,
    };
  }

  switch (status) {
    case 400:
      return {
        cause: 'bad-request',
        message: 'The provider rejected the request format or model name (HTTP 400).',
        suggestion: 'Check the selected model ID and any custom headers.',
        canAutoFix: false,
      };
    case 401:
      return {
        cause: 'auth-rejected',
        message: 'The provider rejected your API key (HTTP 401).',
        suggestion: 'Check that your API key is active, copied completely, and matches this provider.',
        canAutoFix: true,
      };
    case 402:
      return {
        cause: 'billing',
        message: 'Billing or credits are required for this provider (HTTP 402).',
        suggestion: 'Add credits or switch to a free-tier model.',
        canAutoFix: false,
      };
    case 403:
      return {
        cause: 'permission',
        message: 'Access denied by provider plan, permission, or region (HTTP 403).',
        suggestion: 'Verify your key permissions or try a model allowed on your plan.',
        canAutoFix: false,
      };
    case 404:
      return {
        cause: 'not-found',
        message: 'The requested API path or model was not found (HTTP 404).',
        suggestion: 'Check the base URL path (for example whether it requires /v1) under Details.',
        canAutoFix: true,
      };
    case 405:
      return {
        cause: 'method-not-allowed',
        message: 'The endpoint does not accept this HTTP method (HTTP 405).',
        suggestion: 'Check that the base URL points to the API root, not a specific page.',
        canAutoFix: false,
      };
    case 408:
      return {
        cause: 'timeout',
        message: 'The provider timed out (HTTP 408).',
        suggestion: 'Retry in a moment or check the provider status.',
        canAutoFix: false,
      };
    case 413:
      return {
        cause: 'payload-too-large',
        message: 'The request payload was too large (HTTP 413).',
        suggestion: 'Shorten the prompt or lower context size.',
        canAutoFix: false,
      };
    case 422:
      return {
        cause: 'unprocessable',
        message: 'The provider could not process the request parameters (HTTP 422).',
        suggestion: 'Check the model name and protocol setting.',
        canAutoFix: false,
      };
    case 429:
      return {
        cause: 'rate-limit',
        message: 'Rate limit reached (HTTP 429). This is a quota limit, not an auth error.',
        suggestion: 'Wait briefly and retry, or switch to another model/provider.',
        canAutoFix: false,
      };
    default:
      if (status && status >= 500) {
        return {
          cause: 'server-error',
          message: `The provider had an internal error (HTTP ${status}).`,
          suggestion: 'This is a provider-side outage; wait and retry.',
          canAutoFix: false,
        };
      }
      return {
        cause: 'unknown',
        message: `Unexpected response from provider${status ? ` (HTTP ${status})` : ''}.`,
        suggestion: 'Expand Details below for the request log and server response.',
        canAutoFix: false,
      };
  }
}

export function isDegradedModelError(status: number | undefined, body: string): boolean {
  if (status !== 400 && status !== 503 && status !== 500) return false;
  const lower = (body ?? '').toLowerCase();
  return (
    lower.includes('degraded function') ||
    lower.includes('cannot be invoked') ||
    lower.includes('function is degraded')
  );
}

export function isAccountUnavailableModelError(status: number | undefined, body: string, providerId?: string): boolean {
  const classified = classifyProviderError({ status, body, providerId });
  return classified.category === 'model_not_enabled' || classified.category === 'model_not_found';
}

export function maskSensitiveIds(text: string): string {
  if (!text) return text;
  return text
    // Mask UUIDs (e.g. NVIDIA Function '<uuid>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<masked-id>')
    // Mask quoted account identifiers (e.g. for account '<id>')
    .replace(/(for account\s+['"])[^'"]+(['"])/gi, '$1<masked-account>$2')
    // Mask request/org/account IDs like req_xxx, org_xxx, acct_xxx, and "(request id: ...)"
    .replace(/\b(req|org|acct)_[A-Za-z0-9_-]+\b/g, '<masked-id>')
    .replace(/(request\s+id:\s*)[A-Za-z0-9_-]+/gi, '$1<masked-id>');
}

export interface RuntimeChatFailureClassification {
  accessStatus: 'unavailable' | 'rate-limited' | 'slow' | 'unknown';
  nextModel?: string;
  retryOnce: boolean;
  message: string;
}

export function classifyRuntimeChatFailure(input: {
  status?: number;
  body?: string;
  timedOut?: boolean;
  model: string;
  fallbackChain: string[];
}): RuntimeChatFailureClassification {
  const nextModel = input.fallbackChain.find((m) => m && m !== input.model);

  if (input.timedOut) {
    return {
      accessStatus: 'slow',
      nextModel,
      retryOnce: true,
      message: nextModel
        ? `${input.model} timed out; retrying once before switching to ${nextModel}.`
        : `${input.model} is slow to respond; try again or pick another model.`,
    };
  }

  if (input.status === 429) {
    return {
      accessStatus: 'rate-limited',
      nextModel,
      retryOnce: false,
      message: nextModel
        ? `${input.model} is rate-limited; switching to ${nextModel}.`
        : `${input.model} is rate-limited. Wait briefly and retry.`,
    };
  }

  if (isDegradedModelError(input.status, input.body ?? '')) {
    return {
      accessStatus: 'slow',
      nextModel,
      retryOnce: false,
      message: nextModel
        ? `${input.model} is currently degraded on the provider's servers; switching to ${nextModel}.`
        : `${input.model} is currently degraded on the provider's servers. Try another model.`,
    };
  }

  if (isAccountUnavailableModelError(input.status, input.body ?? '')) {
    return {
      accessStatus: 'unavailable',
      nextModel,
      retryOnce: false,
      message: nextModel
        ? `${input.model} isn't available on your account; switching to ${nextModel}.`
        : `${input.model} isn't available on your account. Please pick another model.`,
    };
  }

  return {
    accessStatus: 'unknown',
    nextModel,
    retryOnce: false,
    message: `Request to ${input.model} failed${input.status ? ` (HTTP ${input.status})` : ''}.`,
  };
}
