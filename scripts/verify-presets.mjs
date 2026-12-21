import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const REGISTRY_PATH = path.join(ROOT, 'apps/desktop/src/shared/registry.json');
const SHOULD_UPDATE = process.argv.includes('--update');
const TIMEOUT_MS = 8000;

function isPlaceholderUrl(url) {
  return /YOUR_ACCOUNT_ID|YOUR-RESOURCE|YOUR_PROJECT_ID|127\.0\.0\.1|localhost/i.test(url);
}

async function probeGet(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    return { status: res.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = err && typeof err === 'object' && 'cause' in err && err.cause && typeof err.cause === 'object' && 'code' in err.cause
      ? String(err.cause.code)
      : '';
    return { status: 0, error: code || msg };
  } finally {
    clearTimeout(timer);
  }
}

function classify(result) {
  if (result.status === 200) return { ok: true, label: 'OK (200 public)' };
  if (result.status === 401 || result.status === 403) return { ok: true, label: `PATH OK (${result.status} wants key)` };
  if (result.status === 400 || result.status === 405) return { ok: true, label: `PATH OK (${result.status})` };
  if (result.status === 429) return { ok: true, label: 'PATH OK (429 rate-limited)' };
  if (result.status === 404) return { ok: false, label: 'FAIL (404 wrong path)' };
  if (result.status >= 500) return { ok: false, label: `WARN (${result.status} server err)` };
  return { ok: false, label: `FAIL (${result.error || 'network err'})` };
}

async function main() {
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  const today = new Date().toISOString().slice(0, 10);
  const rows = [];
  let passed = 0;
  let failed = 0;
  let skipped = 0;

  for (const preset of registry) {
    const base = String(preset.defaultBaseUrl || '').replace(/\/+$/, '');
    const modelsPath = preset.modelsEndpoint || '';
    const fullUrl = modelsPath ? `${base}${modelsPath}` : base;

    if (preset.isLocal || isPlaceholderUrl(base) || !modelsPath) {
      skipped += 1;
      rows.push({
        preset: preset.id,
        url: fullUrl,
        status: 'SKIP',
        result: preset.isLocal ? 'local server' : isPlaceholderUrl(base) ? 'placeholder URL' : 'no models endpoint',
      });
      continue;
    }

    const res = await probeGet(fullUrl);
    const verdict = classify(res);
    if (verdict.ok) {
      passed += 1;
      if (SHOULD_UPDATE) {
        preset.verified = `${today} (unauthenticated probe)`;
      }
    } else {
      failed += 1;
      if (SHOULD_UPDATE) {
        preset.verified = null;
      }
    }

    rows.push({
      preset: preset.id,
      url: fullUrl,
      status: res.status ? String(res.status) : 'ERR',
      result: verdict.label,
    });
  }

  // Print clean formatted table
  const col = (s, w) => String(s).slice(0, w).padEnd(w);
  console.log('');
  console.log(`${col('PRESET', 24)} ${col('STATUS', 7)} ${col('RESULT', 28)} URL`);
  console.log('-'.repeat(110));
  for (const r of rows) {
    console.log(`${col(r.preset, 24)} ${col(r.status, 7)} ${col(r.result, 28)} ${r.url}`);
  }
  console.log('-'.repeat(110));
  console.log(`Summary: ${passed} path OK, ${failed} failing, ${skipped} skipped (total ${registry.length})`);

  if (SHOULD_UPDATE) {
    fs.writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2) + '\n', 'utf8');
    console.log(`Updated ${REGISTRY_PATH}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
