import { describe, expect, it } from 'vitest';
import {
  exportSettingsJson,
  getDefaultSettings,
  importSettingsJson,
  resolveEffectiveSettings,
  validateSettingValue,
} from '../src/shared/settingsSchema';

describe('settings schema (single source of truth)', () => {
  it('returns typed defaults for all implemented categories', () => {
    const defaults = getDefaultSettings();
    expect(defaults['general.startupBehavior']).toBe('last-project');
    expect(defaults['appearance.effectsMode']).toBe('full');
    expect(defaults['appearance.theme']).toBe('emerald-dark');
    expect(defaults['agent.maxSteps']).toBe(12);
    expect(defaults['rules.loadAgentsMd']).toBe(true);
    expect(defaults['permissions.defaultCommandPolicy']).toBe('ask');
  });

  it('validates types, bounds, hex colors, and relative rules paths', () => {
    expect(validateSettingValue('agent.maxSteps', 20).ok).toBe(true);
    expect(validateSettingValue('agent.maxSteps', 999).ok).toBe(false);
    expect(validateSettingValue('appearance.accentColor', '#34d399').ok).toBe(true);
    expect(validateSettingValue('appearance.accentColor', 'red').ok).toBe(false);
    expect(validateSettingValue('rules.agentsMdPath', '../secret.md').ok).toBe(false);
    expect(validateSettingValue('rules.agentsMdPath', 'docs/AGENTS.md').ok).toBe(true);
    expect(validateSettingValue('unknown.key', 123).ok).toBe(false);
  });

  it('applies override precedence: defaults < user < project', () => {
    const resolved = resolveEffectiveSettings(
      {
        'general.profileName': 'Alex',
        'appearance.effectsMode': 'calm',
        'agent.maxSteps': 20,
      },
      {
        'agent.maxSteps': 6,
        'permissions.defaultCommandPolicy': 'deny',
      }
    );

    expect(resolved['general.profileName']).toBe('Alex');
    expect(resolved['appearance.effectsMode']).toBe('calm');
    expect(resolved['agent.maxSteps']).toBe(6);
    expect(resolved['permissions.defaultCommandPolicy']).toBe('deny');
    expect(resolved['rules.loadAgentsMd']).toBe(true);
  });

  it('strips secrets and invalid keys during export and import', () => {
    const exported = exportSettingsJson({
      'general.profileName': 'Jordan',
      'appearance.uiFontSize': 14,
      // @ts-expect-error simulating accidental secret key
      apiKey: 'sk-should-never-export',
    });
    expect(exported).not.toContain('sk-should-never-export');
    expect(exported).toContain('Jordan');

    const imported = importSettingsJson(
      JSON.stringify({
        settings: {
          'general.profileName': 'Sam',
          'agent.maxSteps': 8,
          openai_api_key: 'sk-secret',
          'bad.setting': true,
        },
      })
    );
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.settings['general.profileName']).toBe('Sam');
      expect(imported.settings['agent.maxSteps']).toBe(8);
      expect(imported.skipped).toContain('openai_api_key');
      expect(imported.skipped).toContain('bad.setting');
    }
  });
});
