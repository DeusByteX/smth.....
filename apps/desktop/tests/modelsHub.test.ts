import { describe, expect, it } from 'vitest';
import {
  buildHubEntries,
  filterAndSortHubEntries,
  inferCapabilities,
  makeModelKey,
} from '../src/shared/modelsHub';
import type { ProviderRecord } from '../src/shared/desktopTypes';

function makeProvider(overrides: Partial<ProviderRecord>): ProviderRecord {
  return {
    id: 'p1',
    name: 'Test Provider',
    kind: 'openai',
    baseUrl: 'https://api.example.com/v1',
    model: 'gpt-4o-mini',
    hasKey: true,
    enabled: true,
    sortOrder: 0,
    lastStatus: 'untested',
    models: ['gpt-4o-mini'],
    ...overrides,
  };
}

describe('Models Hub helper', () => {
  it('infers vision, reasoning, and tool capabilities from model IDs', () => {
    expect(inferCapabilities('gpt-4o-mini', 'chat')).toEqual({
      tools: true,
      vision: true,
      reasoning: false,
    });
    expect(inferCapabilities('deepseek/deepseek-r1', 'chat').reasoning).toBe(true);
    expect(inferCapabilities('nvidia/nv-embed-v1', 'embedding').tools).toBe(false);
  });

  it('filters by query, capability, locality, and puts favorites first', () => {
    const pCloud = makeProvider({
      id: 'cloud',
      name: 'Cloud',
      models: ['gpt-4o-mini', 'deepseek/deepseek-r1'],
    });
    const pLocal = makeProvider({
      id: 'local',
      name: 'Ollama',
      kind: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      models: ['qwen2.5-coder:7b'],
    });
    const favs = new Set([makeModelKey('cloud', 'deepseek/deepseek-r1')]);
    const entries = buildHubEntries([pCloud, pLocal], favs, 'cloud');

    const all = filterAndSortHubEntries(entries, {
      query: '',
      providerId: 'all',
      capability: 'all',
      status: 'all',
      locality: 'all',
      showUnavailable: true,
      sortBy: 'name',
    });
    expect(all[0].id).toBe('deepseek/deepseek-r1');

    const localOnly = filterAndSortHubEntries(entries, {
      query: '',
      providerId: 'all',
      capability: 'all',
      status: 'all',
      locality: 'local',
      showUnavailable: true,
      sortBy: 'name',
    });
    expect(localOnly).toHaveLength(1);
    expect(localOnly[0].id).toBe('qwen2.5-coder:7b');
  });

  it('filters and sorts 2000 models quickly', () => {
    const models = Array.from({ length: 2000 }, (_, i) => `vendor/model-${String(i).padStart(4, '0')}`);
    const entries = buildHubEntries([makeProvider({ models })], new Set(), 'p1');
    const t0 = Date.now();
    const res = filterAndSortHubEntries(entries, {
      query: 'model-19',
      providerId: 'all',
      capability: 'all',
      status: 'all',
      locality: 'all',
      showUnavailable: false,
      sortBy: 'name',
    });
    const elapsed = Date.now() - t0;
    expect(res.length).toBe(100);
    expect(elapsed).toBeLessThan(200);
  });
});
