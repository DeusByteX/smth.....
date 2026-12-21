import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  XCircle,
} from 'lucide-react';
import type {
  FetchedModelItem,
  ModelAccessStatus,
  ProviderAttemptSummary,
  ProviderKeyDiagnostics,
  ProviderRecord,
  ProviderSavePayload,
  ProviderTestResult,
  ProviderTestSteps,
  VerifyAccessProgress,
} from '../../shared/desktopTypes';
import { checkKeyPrefixMismatch, getKeyPlaceholder } from '../../shared/keyHints';
import { classifyModel, isChatCapable, pickPreferredChatModel } from '../../shared/modelClassifier';
import type { RegistryAuthStyle, RegistryPreset, RegistryProtocol } from '../../shared/registrySchema';
import { CustomProviderWizard } from './CustomProviderWizard';
import { ProviderPicker } from './ProviderPicker';

interface ProvidersPanelProps {
  providers: ProviderRecord[];
  defaultProviderId: string;
  safeStorageAvailable: boolean;
  onSetDefault: (id: string) => Promise<void>;
  onSave: (input: ProviderSavePayload) => Promise<ProviderRecord>;
  onSetEnabled: (id: string, enabled: boolean) => Promise<void>;
  onDuplicate: (id: string) => Promise<void>;
  onReorder: (id: string, direction: 'up' | 'down') => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onTest: (input: {
    baseUrl: string;
    model: string;
    kind: ProviderRecord['kind'];
    apiKey?: string;
    providerId?: string;
    orgId?: string;
    customHeaders?: Record<string, string>;
    chatTimeoutMs?: number;
  }) => Promise<ProviderTestResult>;
  onFetchModels: (input: {
    baseUrl: string;
    kind: ProviderRecord['kind'];
    apiKey?: string;
    providerId?: string;
    orgId?: string;
    customHeaders?: Record<string, string>;
  }) => Promise<{ ok: boolean; models: string[]; items: FetchedModelItem[]; error?: string }>;
}

type ProvidersTab = 'configured' | 'picker' | 'custom';

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function protocolToKind(protocol: RegistryProtocol): ProviderRecord['kind'] {
  if (protocol === 'anthropic') return 'anthropic';
  if (protocol === 'ollama') return 'ollama';
  if (protocol === 'openai') return 'openai';
  return 'custom';
}

function humanizeModelId(id: string): string {
  const leaf = id.split('/').pop() ?? id;
  return leaf.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatTime(ts?: number): string {
  if (!ts) return 'never';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const RENDER_WINDOW = 100;

export function ProvidersPanel(props: ProvidersPanelProps) {
  const [tab, setTab] = useState<ProvidersTab>('configured');
  const [registry, setRegistry] = useState<RegistryPreset[]>([]);
  const [recentPresetIds, setRecentPresetIds] = useState<string[]>([]);

  const [editId, setEditId] = useState<string | undefined>(undefined);
  const [selectedPreset, setSelectedPreset] = useState<RegistryPreset | null>(null);
  const [name, setName] = useState('OpenAI');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [orgId, setOrgId] = useState('');
  const [customHeadersText, setCustomHeadersText] = useState('');
  const [firstByteMs, setFirstByteMs] = useState('');
  const [firstTokenMs, setFirstTokenMs] = useState('');
  const [idleGapMs, setIdleGapMs] = useState('');

  const [fetchedItems, setFetchedItems] = useState<FetchedModelItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [includeLocked, setIncludeLocked] = useState(false);
  const [includeOtherTypes, setIncludeOtherTypes] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [chatTimeoutSec, setChatTimeoutSec] = useState(45);
  const [verifyCap, setVerifyCap] = useState(50);
  const [verifying, setVerifying] = useState(false);
  const [verifyProgress, setVerifyProgress] = useState<VerifyAccessProgress | null>(null);
  const [lastVerifiedAt, setLastVerifiedAt] = useState<number | null>(null);
  const [modelFilter, setModelFilter] = useState('');
  const [manualModel, setManualModel] = useState('');
  const [renderLimit, setRenderLimit] = useState(RENDER_WINDOW);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [copiedDetails, setCopiedDetails] = useState(false);
  const [fetchFailed, setFetchFailed] = useState(false);

  const [saving, setSaving] = useState(false);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{ id: string; name: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'ok' | 'warn' | 'err';
    message: string;
    suggestion?: string;
    adjustedBaseUrl?: string;
    steps?: ProviderTestSteps;
    attempts?: ProviderAttemptSummary[];
    rawDetails?: string;
    diagnostics?: ProviderKeyDiagnostics;
  } | null>(null);

  useEffect(() => {
    void window.omni.registry.list().then((list) => {
      setRegistry(list);
      if (list.length > 0 && !selectedPreset) {
        setSelectedPreset(list[0]);
      }
    });
    const unsub = window.omni.providers.onVerifyProgress((progress) => {
      setVerifyProgress(progress);
      setFetchedItems((prev) =>
        prev.map((m) =>
          m.id === progress.currentModel
            ? { ...m, accessStatus: progress.status, accessSource: 'probe' }
            : m
        )
      );
    });
    return () => unsub();
  }, []);

  const clearStaleError = () => {
    if (feedback?.kind === 'err') setFeedback(null);
  };

  const selectForEdit = (p: ProviderRecord) => {
    setEditId(p.id);
    const matched =
      registry.find((pr) => pr.defaultBaseUrl === p.baseUrl) ??
      registry.find((pr) => protocolToKind(pr.protocol) === p.kind) ??
      null;
    setSelectedPreset(matched);
    setName(p.name);
    setBaseUrl(p.baseUrl);
    setModel(p.model);
    setApiKey('');
    setOrgId(p.orgId ?? '');
    setCustomHeadersText(p.customHeaders ? JSON.stringify(p.customHeaders, null, 2) : '');
    setFirstByteMs(p.timeouts?.firstByteMs ? String(p.timeouts.firstByteMs) : '');
    setFirstTokenMs(p.timeouts?.firstTokenMs ? String(p.timeouts.firstTokenMs) : '');
    setIdleGapMs(p.timeouts?.idleGapMs ? String(p.timeouts.idleGapMs) : '');
    const items: FetchedModelItem[] = (p.models ?? []).map((id) => {
      const cls = classifyModel(id);
      return { id, displayName: humanizeModelId(id), ...cls };
    });
    setFetchedItems(items);
    setSelectedIds(new Set(p.models ?? []));
    setRenderLimit(RENDER_WINDOW);
    setDuplicatePrompt(null);
    setFetchFailed(false);
    setFeedback(null);
    setShowDetails(false);
    setTab('configured');
  };

  const applyPreset = (preset: RegistryPreset) => {
    setEditId(undefined);
    setSelectedPreset(preset);
    setName(preset.name);
    setBaseUrl(preset.defaultBaseUrl);
    setModel('');
    setApiKey('');
    setOrgId('');
    setCustomHeadersText(
      Object.keys(preset.extraHeaders).length > 0
        ? JSON.stringify(preset.extraHeaders, null, 2)
        : ''
    );
    setFirstByteMs('');
    setFirstTokenMs('');
    setIdleGapMs('');
    setFetchedItems([]);
    setSelectedIds(new Set());
    setManualModel('');
    setRenderLimit(RENDER_WINDOW);
    setDuplicatePrompt(null);
    setFetchFailed(false);
    setShowAdvanced(false);
    setShowDetails(false);
    setFeedback(null);
    setRecentPresetIds((prev) => [preset.id, ...prev.filter((id) => id !== preset.id)].slice(0, 6));
    setTab('configured');
  };

  const parseHeaders = (): { ok: true; value?: Record<string, string> } | { ok: false; error: string } => {
    const trimmed = customHeadersText.trim();
    if (!trimmed) return { ok: true, value: undefined };
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: 'Custom headers must be a JSON object.' };
      }
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) clean[k] = String(v);
      return { ok: true, value: clean };
    } catch {
      return { ok: false, error: 'Custom headers must be valid JSON.' };
    }
  };

  const activeKind = selectedPreset ? protocolToKind(selectedPreset.protocol) : 'openai';
  const isLocalPreset = selectedPreset?.isLocal ?? false;
  const keyPlaceholder = getKeyPlaceholder(selectedPreset?.id ?? activeKind, isLocalPreset);

  const keyPrefixWarning = useMemo(
    () => (apiKey.trim() ? checkKeyPrefixMismatch(apiKey, selectedPreset?.id ?? activeKind) : null),
    [apiKey, selectedPreset, activeKind]
  );

  const filteredItems = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    return fetchedItems.filter((m) => {
      const type = m.modelType ?? 'chat';
      if (!includeOtherTypes && !isChatCapable(type)) return false;
      if (!showUnavailable && m.accessStatus === 'unavailable') return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q);
    });
  }, [fetchedItems, modelFilter, includeOtherTypes, showUnavailable]);

  const lockedCount = useMemo(() => fetchedItems.filter((m) => m.locked).length, [fetchedItems]);
  const unavailableCount = useMemo(
    () => fetchedItems.filter((m) => m.accessStatus === 'unavailable').length,
    [fetchedItems]
  );
  const availableCount = useMemo(
    () => fetchedItems.filter((m) => m.accessStatus === 'available').length,
    [fetchedItems]
  );
  const otherTypeCount = useMemo(
    () => fetchedItems.filter((m) => !isChatCapable(m.modelType ?? 'chat')).length,
    [fetchedItems]
  );
  const isCatalogWithLockedModels = ['nvidia', 'huggingface', 'openrouter', 'github-models'].includes(
    (selectedPreset?.id ?? activeKind).toLowerCase()
  );

  const visibleSlice = useMemo(
    () => filteredItems.slice(0, renderLimit),
    [filteredItems, renderLimit]
  );

  const handleSelectAll = () => {
    const next = new Set<string>();
    let skippedLocked = 0;
    let skippedOther = 0;
    for (const item of fetchedItems) {
      if (!isChatCapable(item.modelType ?? 'chat') && !includeOtherTypes) {
        skippedOther += 1;
        continue;
      }
      if (item.locked && !includeLocked) {
        skippedLocked += 1;
        continue;
      }
      if (item.accessStatus === 'unavailable' && !showUnavailable) {
        skippedLocked += 1;
        continue;
      }
      next.add(item.id);
    }
    setSelectedIds(next);
    const notes: string[] = [];
    if (skippedLocked > 0) notes.push(`${skippedLocked} locked skipped`);
    if (skippedOther > 0) notes.push(`${skippedOther} non-chat skipped`);
    if (notes.length > 0) {
      setFeedback({
        kind: 'warn',
        message: `Selected ${next.size} model(s) (${notes.join(', ')}).`,
      });
    }
  };

  const handleSelectVisible = () => {
    const next = new Set(selectedIds);
    for (const item of filteredItems) {
      if (item.locked && !includeLocked) continue;
      next.add(item.id);
    }
    setSelectedIds(next);
  };

  const handleSelectNone = () => setSelectedIds(new Set());

  const toggleModelId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleFetchModels = async () => {
    if (!isValidHttpUrl(baseUrl)) {
      setFeedback({ kind: 'err', message: 'Enter a valid Base URL before fetching models.' });
      return;
    }
    const headers = parseHeaders();
    if (!headers.ok) {
      setFeedback({ kind: 'err', message: headers.error });
      return;
    }

    const fb = Number(firstByteMs);
    const ft = Number(firstTokenMs);
    const ig = Number(idleGapMs);
    const timeouts =
      fb > 0 || ft > 0 || ig > 0
        ? {
            firstByteMs: fb > 0 ? fb : undefined,
            firstTokenMs: ft > 0 ? ft : undefined,
            idleGapMs: ig > 0 ? ig : undefined,
          }
        : undefined;
    setFetchingModels(true);
    setFetchFailed(false);
    setFeedback(null);
    try {
      const res = await props.onFetchModels({
        baseUrl: baseUrl.trim(),
        kind: activeKind,
        apiKey: apiKey.trim() || undefined,
        providerId: editId,
        orgId: orgId.trim() || undefined,
        customHeaders: headers.value,
      });
      if (!res.ok) {
        setFetchFailed(true);
        setShowAdvanced(true);
        setFeedback({
          kind: 'err',
          message: res.error ?? 'Could not fetch models.',
          suggestion: 'Use "Add models manually (Advanced)" below to enter a model ID.',
        });
        return;
      }
      const items = res.items.map((m) => ({
        ...m,
        ...(m.modelType ? {} : classifyModel(m.id)),
      }));
      setFetchedItems(items);
      setRenderLimit(RENDER_WINDOW);
      const preferred = pickPreferredChatModel(
        items.map((m) => ({
          id: m.id,
          displayName: m.displayName,
          modelType: m.modelType ?? 'chat',
          inferred: Boolean(m.inferred),
          locked: m.locked,
        })),
        selectedPreset?.id ?? activeKind
      );
      if (preferred && (!model.trim() || !isChatCapable(classifyModel(model).modelType))) {
        setModel(preferred.id);
      }
      setFeedback({
        kind: 'ok',
        message: `Fetched ${items.length} model${items.length === 1 ? '' : 's'}${preferred ? `. Default chat model: ${preferred.id}` : ''}.`,
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const commitSave = async (targetId?: string, forceKeepBoth = false) => {
    if (saving) return;
    const selectedList = Array.from(selectedIds);
    const chosenModel =
      model.trim() ||
      pickPreferredChatModel(
        fetchedItems.map((m) => ({
          id: m.id,
          displayName: m.displayName,
          modelType: m.modelType ?? 'chat',
          inferred: Boolean(m.inferred),
          locked: m.locked,
        })),
        selectedPreset?.id ?? activeKind
      )?.id ||
      selectedList[0];

    if (!name.trim() || !isValidHttpUrl(baseUrl)) {
      setFeedback({ kind: 'err', message: 'Provider name and valid Base URL are required.' });
      return;
    }
    if (!chosenModel) {
      setFeedback({ kind: 'err', message: 'Fetch and select a model (or add one under Advanced).' });
      return;
    }

    if (!targetId && !forceKeepBoth) {
      const dup = await window.omni.providers.checkDuplicate({
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      if (dup) {
        setDuplicatePrompt(dup);
        return;
      }
    }

    const headers = parseHeaders();
    if (!headers.ok) {
      setFeedback({ kind: 'err', message: headers.error });
      return;
    }

    const fb = Number(firstByteMs);
    const ft = Number(firstTokenMs);
    const ig = Number(idleGapMs);
    const timeouts =
      fb > 0 || ft > 0 || ig > 0
        ? {
            firstByteMs: fb > 0 ? fb : undefined,
            firstTokenMs: ft > 0 ? ft : undefined,
            idleGapMs: ig > 0 ? ig : undefined,
          }
        : undefined;

    setSaving(true);
    setDuplicatePrompt(null);
    try {
      const saved = await props.onSave({
        id: targetId,
        name: name.trim(),
        kind: activeKind,
        baseUrl: baseUrl.trim(),
        model: chosenModel,
        apiKey: apiKey.trim() || undefined,
        orgId: orgId.trim() || undefined,
        customHeaders: headers.value,
        timeouts,
        models: selectedList.length > 0 ? selectedList : [chosenModel],
      });
      setEditId(saved.id);
      setApiKey('');
      setFeedback({
        kind: 'ok',
        message: `${saved.models.length} added.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        message: `Failed to save: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCleanupDuplicates = async () => {
    const res = await window.omni.providers.cleanupDuplicates();
    const list = await window.omni.providers.list();
    setFeedback({
      kind: 'ok',
      message:
        res.removed > 0
          ? `Removed ${res.removed} duplicate provider${res.removed === 1 ? '' : 's'} (${res.remaining} remaining).`
          : 'No duplicate providers found.',
    });
    if (list.length > 0 && !list.some((p) => p.id === editId)) {
      selectForEdit(list[0]);
    }
    // Reload parent state via save/delete callback pattern
    window.dispatchEvent(new CustomEvent('omni:providers-changed'));
  };

  const handleAddManualModel = () => {
    const id = manualModel.trim();
    if (!id) return;
    const cls = classifyModel(id);
    setFetchedItems((prev) =>
      prev.some((m) => m.id === id)
        ? prev
        : [{ id, displayName: humanizeModelId(id), ...cls }, ...prev]
    );
    setSelectedIds((prev) => new Set(prev).add(id));
    if (isChatCapable(cls.modelType)) setModel(id);
    setManualModel('');
  };

  const handleVerifyAccess = async () => {
    const chatModels = fetchedItems
      .filter((m) => isChatCapable(m.modelType ?? 'chat'))
      .map((m) => m.id);
    if (chatModels.length === 0) {
      setFeedback({ kind: 'warn', message: 'Fetch models first before running Verify access.' });
      return;
    }
    const headers = parseHeaders();
    if (!headers.ok) {
      setFeedback({ kind: 'err', message: headers.error });
      return;
    }

    const fb = Number(firstByteMs);
    const ft = Number(firstTokenMs);
    const ig = Number(idleGapMs);
    const timeouts =
      fb > 0 || ft > 0 || ig > 0
        ? {
            firstByteMs: fb > 0 ? fb : undefined,
            firstTokenMs: ft > 0 ? ft : undefined,
            idleGapMs: ig > 0 ? ig : undefined,
          }
        : undefined;
    setVerifying(true);
    setVerifyProgress({ done: 0, total: Math.min(verifyCap, chatModels.length), currentModel: '', status: 'unverified' });
    try {
      const res = await window.omni.providers.verifyAccess({
        baseUrl: baseUrl.trim(),
        kind: activeKind,
        apiKey: apiKey.trim() || undefined,
        providerId: editId,
        orgId: orgId.trim() || undefined,
        customHeaders: headers.value,
        models: chatModels,
        cap: verifyCap,
        chatTimeoutMs: Math.max(1, chatTimeoutSec) * 1000,
      });
      setLastVerifiedAt(res.checkedAt);
      setFetchedItems((prev) =>
        prev.map((m) => {
          const st: ModelAccessStatus | undefined = res.statuses[m.id];
          return st ? { ...m, accessStatus: st, accessSource: 'probe' } : m;
        })
      );
      const avail = Object.values(res.statuses).filter((s) => s === 'available').length;
      const unavail = Object.values(res.statuses).filter((s) => s === 'unavailable').length;
      const slow = Object.values(res.statuses).filter((s) => s === 'slow').length;
      setFeedback({
        kind: avail > 0 ? 'ok' : 'warn',
        message: `${res.cancelled ? 'Cancelled.' : 'Verify access complete:'} ${avail} available, ${unavail} unavailable, ${slow} slow.`,
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleAddAvailableOnly = () => {
    const availIds = fetchedItems
      .filter((m) => m.accessStatus === 'available')
      .map((m) => m.id);
    setSelectedIds(new Set(availIds));
    if (availIds[0]) setModel(availIds[0]);
  };

  const handleTest = async () => {
    const testModel = model.trim() || Array.from(selectedIds)[0] || '';
    if (!isValidHttpUrl(baseUrl)) {
      setFeedback({ kind: 'err', message: 'Base URL must be a valid http:// or https:// URL.' });
      return;
    }
    if (!testModel) {
      setFeedback({
        kind: 'err',
        message: 'Fetch and select a model first (or enter a manual Model ID under Advanced).',
      });
      return;
    }
    const headers = parseHeaders();
    if (!headers.ok) {
      setFeedback({ kind: 'err', message: headers.error });
      return;
    }

    const fb = Number(firstByteMs);
    const ft = Number(firstTokenMs);
    const ig = Number(idleGapMs);
    const timeouts =
      fb > 0 || ft > 0 || ig > 0
        ? {
            firstByteMs: fb > 0 ? fb : undefined,
            firstTokenMs: ft > 0 ? ft : undefined,
            idleGapMs: ig > 0 ? ig : undefined,
          }
        : undefined;

    setTesting(true);
    setFeedback(null);
    setShowDetails(false);
    try {
      const res = await props.onTest({
        baseUrl: baseUrl.trim(),
        model: testModel,
        kind: activeKind,
        apiKey: apiKey.trim() || undefined,
        providerId: editId,
        orgId: orgId.trim() || undefined,
        customHeaders: headers.value,
        chatTimeoutMs: Math.max(1, chatTimeoutSec) * 1000,
      });
      if (res.modelStatuses) {
        setFetchedItems((prev) =>
          prev.map((m) => {
            const st = res.modelStatuses?.[m.id];
            return st ? { ...m, accessStatus: st, accessSource: 'probe' } : m;
          })
        );
      }
      if (res.switchedDefaultModel) {
        setModel(res.switchedDefaultModel);
      }
      setFeedback({
        kind: res.ok ? 'ok' : 'err',
        message: res.message,
        suggestion: res.suggestion,
        adjustedBaseUrl: res.adjustedBaseUrl,
        steps: res.steps,
        attempts: res.attempts,
        rawDetails: res.rawDetails,
        diagnostics: res.diagnostics,
      });
    } catch (testErr) {
      setFeedback({
        kind: 'err',
        message: 'Connection test failed unexpectedly.',
        rawDetails: testErr instanceof Error ? testErr.message : String(testErr),
      });
    } finally {
      setTesting(false);
    }
  };

  const buildDetailsText = (): string => {
    if (!feedback) return '';
    const parts: string[] = [];
    if (feedback.diagnostics) {
      parts.push(
        `host: ${feedback.diagnostics.baseUrlHost}`,
        `status: ${feedback.diagnostics.status ?? 'none'}`,
        `header: ${feedback.diagnostics.headerUsed}`,
        `keyLength: ${feedback.diagnostics.keyLength}`,
        `containsDots: ${feedback.diagnostics.containsDots}`,
        `prefixShape: ${feedback.diagnostics.prefixShape}`
      );
    }
    if (feedback.attempts && feedback.attempts.length > 0) {
      parts.push('\n--- attempts ---');
      for (const a of feedback.attempts) {
        parts.push(
          `#${a.attempt} ${a.method} ${a.url} -> ${a.status ?? a.error ?? 'err'} (${a.elapsedMs}ms) [${a.headerNames.join(', ')}]`
        );
      }
    }
    if (feedback.rawDetails) {
      parts.push(`\n--- server response ---\n${feedback.rawDetails}`);
    }
    return parts.join('\n');
  };

  const handleCopyDetails = async () => {
    const text = buildDetailsText();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedDetails(true);
    setTimeout(() => setCopiedDetails(false), 1600);
  };

  const statusMeta = (p: ProviderRecord) => {
    if (p.lastStatus === 'connected') {
      return { cls: 'connected', label: 'Connected', title: `Connected (last test ${formatTime(p.lastTestedAt)})` };
    }
    if (p.lastStatus === 'error') {
      return {
        cls: 'error',
        label: 'Failed',
        title: `Failed at ${formatTime(p.lastTestedAt)}: ${p.lastError ?? 'Connection failed'}`,
      };
    }
    return { cls: 'untested', label: 'Not tested', title: 'Not tested yet' };
  };

  return (
    <div className="settings-section">
      <div className="settings-card">
        <div className="settings-card-header space-between">
          <div className="subtabs" role="tablist" aria-label="Models and Providers sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'configured'}
              className={`subtab-btn ${tab === 'configured' ? 'active' : ''}`}
              onClick={() => setTab('configured')}
              data-testid="providers-tab-configured"
            >
              <Cpu size={13} />
              <span>Configured ({props.providers.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'picker'}
              className={`subtab-btn ${tab === 'picker' ? 'active' : ''}`}
              onClick={() => setTab('picker')}
              data-testid="providers-tab-picker"
            >
              <Plus size={13} />
              <span>Add from Registry ({registry.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'custom'}
              className={`subtab-btn ${tab === 'custom' ? 'active' : ''}`}
              onClick={() => setTab('custom')}
              data-testid="providers-tab-custom"
            >
              <Wand2 size={13} />
              <span>Custom Wizard</span>
            </button>
          </div>

          <span className={`trust-chip ${props.safeStorageAvailable ? 'ok' : 'warn'}`}>
            <Shield size={12} />
            {props.safeStorageAvailable ? 'OS keychain encryption' : 'OS encryption unavailable'}
          </span>
        </div>

        {tab === 'picker' && (
          <ProviderPicker
            registry={registry}
            recentIds={recentPresetIds}
            onSelectPreset={applyPreset}
            onImportPresets={async (raw) => {
              const res = await window.omni.registry.importPresets(raw);
              setRegistry(res.registry);
              return res;
            }}
            onCheckUrls={() => window.omni.registry.checkUrls()}
          />
        )}

        {tab === 'custom' && (
          <CustomProviderWizard
            onAutoDetect={(input) => window.omni.providers.autoDetect(input)}
            onParseSnippet={(raw) => window.omni.providers.parseSnippet(raw)}
            onSaveDetected={async (input: {
              name: string;
              baseUrl: string;
              protocol: RegistryProtocol;
              authStyle: RegistryAuthStyle;
              apiKey?: string;
              model: string;
              extraHeaders?: Record<string, string>;
            }) => {
              await props.onSave({
                name: input.name,
                kind: protocolToKind(input.protocol),
                baseUrl: input.baseUrl,
                model: input.model,
                apiKey: input.apiKey,
                customHeaders: input.extraHeaders,
                models: [input.model],
              });
              setTab('configured');
            }}
          />
        )}

        {tab === 'configured' && (
          <div className="providers-layout">
            <div className="providers-sidebar">
              <button
                type="button"
                className="btn-secondary full-width"
                onClick={() => setTab('picker')}
                data-testid="provider-new-btn"
              >
                <Plus size={14} />
                <span>Add from registry</span>
              </button>

              {props.providers.length > 1 && (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => void handleCleanupDuplicates()}
                  data-testid="cleanup-duplicates-btn"
                >
                  <Sparkles size={12} />
                  <span>Clean up duplicates</span>
                </button>
              )}

              {props.providers.length === 0 ? (
                <div className="empty-state-sm">No providers configured yet</div>
              ) : (
                props.providers.map((p, idx) => {
                  const isDefault = p.id === props.defaultProviderId;
                  const st = statusMeta(p);
                  return (
                    <div
                      key={p.id}
                      className={`provider-card-row ${editId === p.id ? 'selected' : ''} ${p.enabled ? '' : 'disabled'}`}
                    >
                      <button
                        type="button"
                        className="provider-card-main"
                        onClick={() => selectForEdit(p)}
                        title={st.title}
                      >
                        <span className={`status-indicator ${st.cls}`} title={st.title} />
                        <span className="provider-list-meta">
                          <span className="provider-list-name">
                            {p.name} {isDefault && <span className="default-tag">default</span>}
                          </span>
                          <span className="provider-list-model mono">
                            {st.label} · {p.models.length} model{p.models.length === 1 ? '' : 's'}
                          </span>
                        </span>
                      </button>

                      <div className="provider-row-controls">
                        <button
                          type="button"
                          className="icon-btn"
                          title={isDefault ? 'Default provider' : 'Set as default'}
                          aria-label={`Set ${p.name} as default`}
                          onClick={() => void props.onSetDefault(p.id)}
                        >
                          <Star size={12} fill={isDefault ? 'currentColor' : 'none'} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={idx === 0}
                          title="Move up"
                          aria-label={`Move ${p.name} up`}
                          onClick={() => void props.onReorder(p.id, 'up')}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={idx === props.providers.length - 1}
                          title="Move down"
                          aria-label={`Move ${p.name} down`}
                          onClick={() => void props.onReorder(p.id, 'down')}
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Duplicate provider"
                          aria-label={`Duplicate ${p.name}`}
                          onClick={() => void props.onDuplicate(p.id)}
                        >
                          <Copy size={12} />
                        </button>
                        <label className="mini-toggle" title={p.enabled ? 'Enabled' : 'Disabled'}>
                          <input
                            type="checkbox"
                            checked={p.enabled}
                            onChange={(e) => void props.onSetEnabled(p.id, e.target.checked)}
                            aria-label={`Enable ${p.name}`}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="provider-form">
              {selectedPreset && !selectedPreset.verified && (
                <div className="feedback-banner warn">
                  <AlertTriangle size={14} />
                  <span>
                    {selectedPreset.name} preset URL is marked <strong>unverified</strong>.
                  </span>
                </div>
              )}

              {duplicatePrompt && (
                <div className="feedback-banner warn" role="alert" data-testid="duplicate-warning">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
                    <span>
                      You already have <strong>{duplicatePrompt.name}</strong> with this URL and key. Merge, replace, or keep both?
                    </span>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void commitSave(duplicatePrompt.id, false)}
                      >
                        Merge / Replace
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void commitSave(undefined, true)}
                      >
                        Keep both
                      </button>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setDuplicatePrompt(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="settings-grid">
                <div className="field">
                  <label htmlFor="prov-name">Display name</label>
                  <input
                    id="prov-name"
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      clearStaleError();
                    }}
                    data-testid="provider-name-input"
                  />
                </div>

                <div className="field">
                  <label htmlFor="prov-url">Base URL</label>
                  <input
                    id="prov-url"
                    type="text"
                    className="mono"
                    value={baseUrl}
                    onChange={(e) => {
                      setBaseUrl(e.target.value);
                      clearStaleError();
                    }}
                    data-testid="provider-url-input"
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="prov-key">
                  API key{' '}
                  {editId
                    ? '(leave blank to keep stored key)'
                    : isLocalPreset
                      ? '(optional for local server)'
                      : '(encrypted in OS keychain)'}
                </label>
                <input
                  id="prov-key"
                  type="password"
                  className="mono"
                  placeholder={keyPlaceholder}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    clearStaleError();
                  }}
                  data-testid="provider-key-input"
                />
                {keyPrefixWarning && (
                  <span className="field-warn" data-testid="key-prefix-warning">
                    {keyPrefixWarning}
                  </span>
                )}
              </div>

              <div className="models-box">
                <div className="models-toolbar">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={fetchingModels}
                    onClick={() => void handleFetchModels()}
                    data-testid="provider-fetch-models-btn"
                  >
                    <RefreshCw size={12} />
                    <span>{fetchingModels ? 'Fetching…' : 'Fetch models'}</span>
                  </button>

                  {fetchedItems.length > 0 && (
                    <>
                      <span className="mono muted" data-testid="models-selected-count">
                        {selectedIds.size} of {fetchedItems.length} selected
                      </span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={handleSelectAll}
                        data-testid="models-select-all"
                      >
                        Select all
                      </button>
                      <button type="button" className="link-btn" onClick={handleSelectVisible}>
                        Select visible
                      </button>
                      <button type="button" className="link-btn" onClick={handleSelectNone}>
                        Select none
                      </button>
                    </>
                  )}
                </div>

                {fetchedItems.length > 0 && (
                  <>
                    {isCatalogWithLockedModels && !lastVerifiedAt && (
                      <div className="muted" style={{ fontSize: '11.5px' }}>
                        Run <strong>Verify access</strong> to hide models you cannot use (probes may use a tiny amount of quota on paid keys).
                      </div>
                    )}

                    <div className="verify-bar">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                          <span className="muted">Cap:</span>
                          <input
                            type="number"
                            min={1}
                            max={200}
                            value={verifyCap}
                            onChange={(e) => setVerifyCap(Math.max(1, Number(e.target.value) || 50))}
                            style={{ width: '62px', padding: '3px 6px' }}
                            data-testid="verify-cap-input"
                          />
                        </label>
                        {verifying ? (
                          <button
                            type="button"
                            className="btn-danger"
                            onClick={() => void window.omni.providers.cancelVerify()}
                            data-testid="verify-cancel-btn"
                          >
                            Cancel
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => void handleVerifyAccess()}
                            data-testid="verify-access-btn"
                          >
                            Verify access
                          </button>
                        )}
                        {availableCount > 0 && (
                          <button
                            type="button"
                            className="link-btn"
                            onClick={handleAddAvailableOnly}
                            data-testid="add-available-btn"
                          >
                            Select available ({availableCount})
                          </button>
                        )}
                      </div>
                      {verifyProgress && (
                        <>
                          <span className="mono muted" data-testid="verify-progress-text">
                            {verifyProgress.done}/{verifyProgress.total}
                          </span>
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{
                                width: `${verifyProgress.total > 0 ? Math.round((verifyProgress.done / verifyProgress.total) * 100) : 0}%`,
                              }}
                            />
                          </div>
                        </>
                      )}
                    </div>

                    <div className="models-filter-row">
                      <div className="search-field" style={{ flex: 1 }}>
                        <Search size={12} className="muted" />
                        <input
                          type="text"
                          placeholder="Filter fetched models…"
                          value={modelFilter}
                          onChange={(e) => {
                            setModelFilter(e.target.value);
                            setRenderLimit(RENDER_WINDOW);
                          }}
                        />
                      </div>
                      {otherTypeCount > 0 && (
                        <label className="switch-label">
                          <input
                            type="checkbox"
                            checked={includeOtherTypes}
                            onChange={(e) => setIncludeOtherTypes(e.target.checked)}
                            data-testid="models-include-other"
                          />
                          <span>Other types ({otherTypeCount})</span>
                        </label>
                      )}
                      {unavailableCount > 0 && (
                        <label className="switch-label">
                          <input
                            type="checkbox"
                            checked={showUnavailable}
                            onChange={(e) => setShowUnavailable(e.target.checked)}
                            data-testid="models-show-unavailable"
                          />
                          <span>Unavailable ({unavailableCount})</span>
                        </label>
                      )}
                      {lockedCount > 0 && (
                        <label className="switch-label">
                          <input
                            type="checkbox"
                            checked={includeLocked}
                            onChange={(e) => setIncludeLocked(e.target.checked)}
                            data-testid="models-include-locked"
                          />
                          <span>Locked ({lockedCount})</span>
                        </label>
                      )}
                    </div>

                    <div className="models-check-list" data-testid="models-check-list">
                      {visibleSlice.map((item) => {
                        const checked = selectedIds.has(item.id);
                        const type = item.modelType ?? 'chat';
                        const access = item.accessStatus ?? 'unverified';
                        return (
                          <label key={item.id} className="model-check-row">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleModelId(item.id)}
                            />
                            <span className="model-names">
                              <span className="model-display">{item.displayName}</span>
                              <span className="model-id-sub mono">{item.id}</span>
                            </span>
                            <span
                              className={`type-badge ${isChatCapable(type) ? 'chat' : 'other'}`}
                              title={item.inferred ? 'Type inferred from model ID' : 'Reported by provider API'}
                            >
                              {type}
                            </span>
                            {access === 'unavailable' && (
                              <span
                                className="access-badge unavailable"
                                title="Listed by the provider but not enabled for your account"
                              >
                                <Lock size={10} />
                                unavailable
                              </span>
                            )}
                            {access === 'available' && (
                              <span className="access-badge available">available</span>
                            )}
                            {access === 'slow' && (
                              <span className="access-badge slow" title="This model is slow to respond; try again or pick another">
                                slow
                              </span>
                            )}
                            {access === 'rate-limited' && (
                              <span className="access-badge rate-limited" title="Temporarily rate-limited (HTTP 429)">
                                rate-limited
                              </span>
                            )}
                            {item.locked && access !== 'unavailable' && (
                              <span className="pill-warn" title="Paid / locked model">
                                <Lock size={10} />
                                locked
                              </span>
                            )}
                          </label>
                        );
                      })}
                      {filteredItems.length > renderLimit && (
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => setRenderLimit((n) => n + RENDER_WINDOW)}
                        >
                          Show more ({filteredItems.length - renderLimit} remaining)
                        </button>
                      )}
                    </div>

                    <div className="form-actions">
                      <span className="muted" style={{ fontSize: '11.5px' }}>
                        Default chat: <span className="mono">{model || 'auto'}</span>
                      </span>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={selectedIds.size === 0 || saving}
                        onClick={() => void commitSave(editId)}
                        data-testid="models-add-selected"
                      >
                        Add selected ({selectedIds.size})
                      </button>
                    </div>
                  </>
                )}
              </div>

              <div>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setShowAdvanced((v) => !v)}
                  data-testid="provider-advanced-toggle"
                >
                  {showAdvanced ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span>{fetchFailed ? 'Add models manually (Advanced)' : 'Advanced'}</span>
                </button>
                {showAdvanced && (
                  <div className="advanced-box" data-testid="provider-advanced-panel">
                    <div className="field">
                      <label htmlFor="prov-timeout">Chat test timeout (seconds)</label>
                      <input
                        id="prov-timeout"
                        type="number"
                        min={5}
                        max={180}
                        value={chatTimeoutSec}
                        onChange={(e) => setChatTimeoutSec(Math.max(5, Number(e.target.value) || 45))}
                        style={{ maxWidth: '120px' }}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="prov-manual-model">
                        Model ID: the exact name the API expects, for example gpt-4o-mini
                      </label>
                      <div className="manual-model-row">
                        <input
                          id="prov-manual-model"
                          type="text"
                          className="mono"
                          placeholder="e.g. gpt-4o-mini"
                          value={manualModel}
                          onChange={(e) => setManualModel(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleAddManualModel();
                          }}
                          data-testid="provider-manual-model-input"
                        />
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={handleAddManualModel}
                          data-testid="provider-add-manual-btn"
                        >
                          Add manual
                        </button>
                      </div>
                    </div>
                    <div className="field-grid-3" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginTop: '8px' }}>
                      <div className="field">
                        <label htmlFor="prov-timeout-fb">First-byte timeout (ms)</label>
                        <input
                          id="prov-timeout-fb"
                          type="number"
                          placeholder="90000"
                          value={firstByteMs}
                          onChange={(e) => setFirstByteMs(e.target.value)}
                          data-testid="provider-timeout-first-byte"
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="prov-timeout-ft">First-token timeout (ms)</label>
                        <input
                          id="prov-timeout-ft"
                          type="number"
                          placeholder="60000 (180000 reasoning)"
                          value={firstTokenMs}
                          onChange={(e) => setFirstTokenMs(e.target.value)}
                          data-testid="provider-timeout-first-token"
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="prov-timeout-ig">Idle-gap timeout (ms)</label>
                        <input
                          id="prov-timeout-ig"
                          type="number"
                          placeholder="60000"
                          value={idleGapMs}
                          onChange={(e) => setIdleGapMs(e.target.value)}
                          data-testid="provider-timeout-idle-gap"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {feedback && (
                <div
                  className={`feedback-banner ${feedback.kind}`}
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '6px' }}
                  role="status"
                  data-testid="provider-feedback"
                >
                  {feedback.steps && (
                    <div className="steps-box mono" data-testid="test-steps-box">
                      <div className={feedback.steps.models.ok ? 'ok-text' : 'err-text'}>
                        Models endpoint: {feedback.steps.models.summary}
                      </div>
                      <div className={feedback.steps.chat.ok ? 'ok-text' : 'err-text'}>
                        Chat with {feedback.steps.chat.model}: {feedback.steps.chat.summary}
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {feedback.kind === 'ok' && <CheckCircle2 size={14} />}
                    {feedback.kind === 'warn' && <AlertTriangle size={14} />}
                    {feedback.kind === 'err' && <XCircle size={14} />}
                    <span>{feedback.message}</span>
                  </div>

                  {feedback.suggestion && (
                    <div style={{ fontSize: '11.5px', color: 'var(--text)' }}>
                      <strong>Suggested fix:</strong> {feedback.suggestion}
                    </div>
                  )}

                  {feedback.adjustedBaseUrl && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        setBaseUrl(feedback.adjustedBaseUrl!);
                        setFeedback({ kind: 'ok', message: `Updated Base URL to ${feedback.adjustedBaseUrl}` });
                      }}
                      data-testid="apply-url-fix-btn"
                    >
                      Apply fix: use {feedback.adjustedBaseUrl}
                    </button>
                  )}

                  {(feedback.diagnostics || feedback.rawDetails || (feedback.attempts && feedback.attempts.length > 0)) && (
                    <div style={{ width: '100%' }}>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setShowDetails((v) => !v)}
                      >
                        {showDetails ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span>Details</span>
                      </button>
                      {showDetails && (
                        <div className="details-box">
                          <button
                            type="button"
                            className="icon-btn details-copy"
                            title="Copy details"
                            onClick={() => void handleCopyDetails()}
                          >
                            {copiedDetails ? <Check size={12} /> : <Copy size={12} />}
                          </button>
                          <pre className="mono">{buildDetailsText()}</pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="form-actions">
                <div className="actions-left">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={testing}
                    onClick={() => void handleTest()}
                    data-testid="provider-test-btn"
                  >
                    {testing ? 'Testing…' : 'Test Connection'}
                  </button>
                  {editId && (
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() => {
                        void props.onDelete(editId);
                        setEditId(undefined);
                      }}
                    >
                      <Trash2 size={13} />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={saving}
                  onClick={() => void commitSave(editId)}
                  data-testid="provider-save-btn"
                >
                  {saving ? 'Saving…' : 'Save provider'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
