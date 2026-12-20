const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(sk-[a-zA-Z0-9_-]{16,})\b/g, '[REDACTED_KEY]'],
  [/\b(sk-ant-[a-zA-Z0-9_-]{16,})\b/g, '[REDACTED_KEY]'],
  [/\b(sk-or-v1-[a-zA-Z0-9_-]{16,})\b/g, '[REDACTED_KEY]'],
  [/\b(nvapi-[a-zA-Z0-9_-]{16,})\b/g, '[REDACTED_KEY]'],
  [/\b(gsk_[a-zA-Z0-9_-]{16,})\b/g, '[REDACTED_KEY]'],
  [/\b(ghp_[a-zA-Z0-9]{20,})\b/g, '[REDACTED_TOKEN]'],
  [/\b(AIza[0-9A-Za-z\-_]{20,})\b/g, '[REDACTED_KEY]'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED_TOKEN]'],
  [/((?:api[_-]?key|token|secret|password|authorization)\s*[:=]\s*["']?)([^\s"';,]{8,})/gi, '$1[REDACTED]'],
];

/**
 * Redacts known API key, bearer token, and credential patterns from text
 * before logging, storing in SQLite, or returning tool outputs to the UI.
 */
export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  if (!input) return input;
  let out = input;

  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED_SECRET]');
    }
  }

  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
