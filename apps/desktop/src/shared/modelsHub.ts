import type { ModelAccessStatus, ProviderRecord } from './desktopTypes';
import { classifyModel, type ModelType } from './modelClassifier';

export interface HubModelEntry {
  key: string; // `${providerId}::${modelId}`
  providerId: string;
  providerName: string;
  providerKind: ProviderRecord['kind'];
  isLocal: boolean;
  id: string;
  displayName: string;
  modelType: ModelType;
  inferred: boolean;
  accessStatus: ModelAccessStatus;
  capabilities: {
    tools: boolean;
    vision: boolean;
    reasoning: boolean;
  };
  favorite: boolean;
  isDefault: boolean;
}

export function makeModelKey(providerId: string, modelId: string): string {
  return `${providerId}::${modelId}`;
}

export function humanizeModelId(id: string): string {
  const leaf = id.split('/').pop() ?? id;
  return leaf.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function inferCapabilities(id: string, modelType: ModelType): {
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
} {
  const lower = id.toLowerCase();
  const vision = modelType === 'vision' || /(vision|gpt-4o|claude-3|claude-sonnet-4|gemini|pixtral|llava|neva|qwen.*vl)/i.test(lower);
  const reasoning = /(o1|o3|r1|reasoner|thinking|deepseek-r1|qwq)/i.test(lower);
  const tools = modelType === 'chat' || modelType === 'vision';
  return { tools, vision, reasoning };
}

export function buildHubEntries(
  providers: ProviderRecord[],
  favorites: Set<string>,
  defaultProviderId: string
): HubModelEntry[] {
  const entries: HubModelEntry[] = [];
  for (const p of providers) {
    if (!p.enabled) continue;
    const isLocal = p.kind === 'ollama' || p.kind === 'lmstudio' || /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(p.baseUrl);
    for (const modelId of p.models) {
      const { modelType, inferred } = classifyModel(modelId);
      const key = makeModelKey(p.id, modelId);
      entries.push({
        key,
        providerId: p.id,
        providerName: p.name,
        providerKind: p.kind,
        isLocal,
        id: modelId,
        displayName: humanizeModelId(modelId),
        modelType,
        inferred,
        accessStatus: p.lastStatus === 'connected' && p.model === modelId ? 'available' : 'unverified',
        capabilities: inferCapabilities(modelId, modelType),
        favorite: favorites.has(key),
        isDefault: p.id === defaultProviderId && p.model === modelId,
      });
    }
  }
  return entries;
}

export interface HubFilterOptions {
  query: string;
  providerId: string;
  capability: 'all' | 'tools' | 'vision' | 'reasoning';
  status: 'all' | ModelAccessStatus;
  locality: 'all' | 'local' | 'cloud';
  showUnavailable: boolean;
  sortBy: 'name' | 'provider' | 'type';
}

export function filterAndSortHubEntries(
  entries: HubModelEntry[],
  opts: HubFilterOptions
): HubModelEntry[] {
  const q = opts.query.trim().toLowerCase();
  const filtered = entries.filter((e) => {
    if (!opts.showUnavailable && (e.accessStatus === 'unavailable' || e.accessStatus === 'needs-credits')) return false;
    if (opts.providerId !== 'all' && e.providerId !== opts.providerId) return false;
    if (opts.locality === 'local' && !e.isLocal) return false;
    if (opts.locality === 'cloud' && e.isLocal) return false;
    if (opts.status !== 'all' && e.accessStatus !== opts.status) return false;
    if (opts.capability === 'tools' && !e.capabilities.tools) return false;
    if (opts.capability === 'vision' && !e.capabilities.vision) return false;
    if (opts.capability === 'reasoning' && !e.capabilities.reasoning) return false;
    if (!q) return true;
    return (
      e.displayName.toLowerCase().includes(q) ||
      e.id.toLowerCase().includes(q) ||
      e.providerName.toLowerCase().includes(q)
    );
  });

  filtered.sort((a, b) => {
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
    if (opts.sortBy === 'provider') {
      const cmp = a.providerName.localeCompare(b.providerName);
      return cmp !== 0 ? cmp : a.displayName.localeCompare(b.displayName);
    }
    if (opts.sortBy === 'type') {
      const cmp = a.modelType.localeCompare(b.modelType);
      return cmp !== 0 ? cmp : a.displayName.localeCompare(b.displayName);
    }
    return a.displayName.localeCompare(b.displayName);
  });

  return filtered;
}
