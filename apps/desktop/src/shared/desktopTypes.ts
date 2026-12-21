import type { ProviderConfig, WorkspaceInfo } from '@omni/engine';
import type { ModelType } from './modelClassifier';

export type EffectsMode = 'full' | 'calm';
export type LayoutMode = 'home-chat' | 'editor';
export type PermissionDefault = 'ask' | 'deny';
export type ProviderStatus = 'untested' | 'connected' | 'error';
export type ModelAccessStatus =
  | 'unverified'
  | 'available'
  | 'unavailable'
  | 'needs-credits'
  | 'rate-limited'
  | 'slow'
  | 'unknown';

export interface AppSettings {
  profileName: string;
  effectsMode: EffectsMode;
  layoutMode: LayoutMode;
  permissionDefault: PermissionDefault;
  rulesEnabled: boolean;
  defaultProviderId: string;
}

export interface ProviderTimeouts {
  firstByteMs?: number;
  firstTokenMs?: number;
  idleGapMs?: number;
}

export interface ProviderRecord extends ProviderConfig {
  enabled: boolean;
  sortOrder: number;
  orgId?: string;
  customHeaders?: Record<string, string>;
  timeouts?: ProviderTimeouts;
  lastStatus: ProviderStatus;
  lastError?: string;
  lastTestedAt?: number;
  keyNeedsReentry?: boolean;
  models: string[];
}

export interface ProviderSavePayload {
  id?: string;
  name: string;
  kind: ProviderConfig['kind'];
  baseUrl: string;
  model: string;
  apiKey?: string;
  enabled?: boolean;
  orgId?: string;
  customHeaders?: Record<string, string>;
  timeouts?: ProviderTimeouts;
  models?: string[];
}

export interface ProviderKeyDiagnostics {
  keyLength: number;
  containsDots: boolean;
  prefixShape: string;
  headerUsed: string;
  baseUrlHost: string;
  status?: number;
}

export interface ProviderAttemptSummary {
  attempt: number;
  method: string;
  url: string;
  headerNames: string[];
  status?: number;
  elapsedMs: number;
  error?: string;
}

export interface ProviderTestSteps {
  models: {
    ok: boolean;
    count?: number;
    summary: string;
  };
  chat: {
    ok: boolean;
    model: string;
    summary: string;
  };
}

export interface ProviderTestResult {
  ok: boolean;
  cause?: string;
  category?: 'auth' | 'url' | 'model' | 'rate-limit' | 'network' | 'http';
  message: string;
  suggestion?: string;
  authStyleUsed?: string;
  adjustedBaseUrl?: string;
  switchedDefaultModel?: string;
  modelStatuses?: Record<string, ModelAccessStatus>;
  steps?: ProviderTestSteps;
  attempts?: ProviderAttemptSummary[];
  rawDetails?: string;
  billingUrl?: string;
  diagnostics?: ProviderKeyDiagnostics;
  latencyMs: number;
}

export interface VerifyAccessProgress {
  done: number;
  total: number;
  currentModel: string;
  status: ModelAccessStatus;
}

export interface VerifyAccessResult {
  cancelled: boolean;
  statuses: Record<string, ModelAccessStatus>;
  summary?: string;
  checkedAt: number;
}

export interface FetchedModelItem {
  id: string;
  displayName: string;
  modelType?: ModelType;
  inferred?: boolean;
  locked?: boolean;
  accessStatus?: ModelAccessStatus;
  accessSource?: 'metadata' | 'probe' | 'runtime' | 'user';
}

export interface ProjectInfo extends WorkspaceInfo {
  name: string;
  lastOpened: number;
  isGitRepo: boolean;
  branch: string | null;
}

export interface GitBranchesResult {
  isRepo: boolean;
  current: string | null;
  branches: string[];
  dirty: boolean;
}

export interface GitSwitchResult {
  ok: boolean;
  branch?: string;
  error?: string;
}

export interface AttachmentInfo {
  path: string;
  name: string;
  size: number;
}

export interface SystemInfo {
  appVersion: string;
  electronVersion: string;
  nodeVersion: string;
  platform: string;
  arch: string;
  safeStorageAvailable: boolean;
}
