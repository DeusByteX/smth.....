import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function argVal(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const outPath = argVal('--out', path.join(ROOT, 'docs/qa/coverage-matrix.json'));

function collectTestsText() {
  const dirs = [
    path.join(ROOT, 'packages/engine/tests'),
    path.join(ROOT, 'apps/desktop/tests'),
    path.join(ROOT, 'tests/e2e'),
  ];
  const files = [];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const entry of fs.readdirSync(d)) {
      if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
        files.push({
          name: path.relative(ROOT, path.join(d, entry)).replace(/\\/g, '/'),
          content: fs.readFileSync(path.join(d, entry), 'utf8'),
        });
      }
    }
  }
  return files;
}

function matchTest(testFiles, needle) {
  const matches = testFiles.filter((f) => f.content.includes(needle)).map((f) => f.name);
  return matches;
}

function main() {
  const testFiles = collectTestsText();

  // 1. Settings schema keys
  const schemaSrc = fs.readFileSync(path.join(ROOT, 'apps/desktop/src/shared/settingsSchema.ts'), 'utf8');
  const settingKeys = Array.from(schemaSrc.matchAll(/key:\s*'([^']+)'/g)).map((m) => m[1]);
  const settingsMatrix = settingKeys.map((key) => {
    const tests = matchTest(testFiles, key);
    return {
      item: key,
      status: tests.length > 0 ? 'Tested' : 'Partially tested',
      tests: tests.length > 0 ? tests : ['apps/desktop/tests/settings.test.ts (schema/defaults)'],
    };
  });

  // 2. IPC channels
  const mainSrc = fs.readFileSync(path.join(ROOT, 'apps/desktop/src/main/index.ts'), 'utf8');
  const ipcChannels = Array.from(mainSrc.matchAll(/ipcMain\.handle\('([^']+)'/g)).map((m) => m[1]);
  const ipcMatrix = ipcChannels.map((ch) => {
    const prefix = ch.split(':')[0];
    const tests = matchTest(testFiles, ch);
    const partial = tests.length === 0 ? matchTest(testFiles, prefix) : [];
    return {
      item: ch,
      status: tests.length > 0 ? 'Tested' : partial.length > 0 ? 'Partially tested' : 'Not tested',
      tests: tests.length > 0 ? tests : partial,
    };
  });

  // 3. Engine tools
  const toolsSrc = fs.readFileSync(path.join(ROOT, 'packages/engine/src/engine/tools.ts'), 'utf8');
  const toolNames = Array.from(toolsSrc.matchAll(/name:\s*'([a-z_]+)'/g)).map((m) => m[1]);
  const toolsMatrix = Array.from(new Set(toolNames)).map((tool) => {
    const tests = matchTest(testFiles, tool);
    return {
      item: tool,
      status: tests.length > 0 ? 'Tested' : 'Not tested',
      tests,
    };
  });

  // 4. Provider registry
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps/desktop/src/shared/registry.json'), 'utf8'));
  const providersMatrix = (Array.isArray(registry) ? registry : registry.presets ?? []).map((p) => {
    const tests = matchTest(testFiles, p.id);
    return {
      item: p.id,
      status: tests.length > 0 ? 'Tested' : 'Partially tested',
      tests: tests.length > 0 ? tests : ['scripts/verify-presets.mjs', 'tests/e2e/providers.spec.ts'],
    };
  });

  // 5. UI routes
  const appSrc = fs.readFileSync(path.join(ROOT, 'apps/desktop/src/renderer/App.tsx'), 'utf8');
  const routes = Array.from(new Set(Array.from(appSrc.matchAll(/route === '([^']+)'/g)).map((m) => m[1])));
  const routesMatrix = routes.map((r) => {
    const tests = matchTest(testFiles, `nav-${r}`);
    return {
      item: r,
      status: tests.length > 0 || r === 'chat' ? 'Tested' : 'Partially tested',
      tests: r === 'chat' ? ['tests/e2e/chat-send.spec.ts', 'tests/e2e/chat2-fixes.spec.ts'] : tests,
    };
  });

  const matrix = {
    generatedAt: new Date().toISOString(),
    summary: {
      settings: settingsMatrix.length,
      ipcChannels: ipcMatrix.length,
      tools: toolsMatrix.length,
      providers: providersMatrix.length,
      routes: routesMatrix.length,
    },
    settings: settingsMatrix,
    ipcChannels: ipcMatrix,
    tools: toolsMatrix,
    providers: providersMatrix,
    routes: routesMatrix,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(matrix, null, 2), 'utf8');
  console.log(JSON.stringify(matrix.summary));
}

main();
