import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileCode2, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react';
import type { SkillRecord } from '@omni/engine';
import type { SkillsSnapshot } from '../../main/skillsManager';

export function SkillsSettingsPanel() {
  const [snapshot, setSnapshot] = useState<SkillsSnapshot>({ skills: [], errors: [], promptTokens: 0 });
  const [reviewSkill, setReviewSkill] = useState<SkillRecord | null>(null);
  const [search, setSearch] = useState('');

  const refresh = async () => {
    const snap = await window.omni.skills.list();
    setSnapshot(snap);
  };

  useEffect(() => {
    void refresh();
    const unsub = window.omni.skills.onChanged((snap) => {
      setSnapshot(snap);
    });
    return () => unsub();
  }, []);

  const filtered = snapshot.skills.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.source.toLowerCase().includes(q)
    );
  });

  return (
    <div className="settings-section-stack">
      <div className="settings-toolbar-row" style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '12px' }}>
        <input
          type="text"
          className="settings-input"
          placeholder="Search skills..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: '260px' }}
        />
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void window.omni.skills.reload().then(setSnapshot)}
          data-testid="skills-reload-btn"
        >
          <RefreshCw size={13} />
          <span>Reload skills</span>
        </button>
        <span className="muted" style={{ fontSize: '12px', marginLeft: 'auto' }}>
          Prompt budget: {snapshot.promptTokens} tokens
        </span>
      </div>

      {snapshot.promptWarning && (
        <div className="chat-action-card" style={{ marginBottom: '12px' }}>
          <div className="chat-error-top">
            <AlertTriangle size={14} />
            <span>{snapshot.promptWarning}</span>
          </div>
        </div>
      )}

      {snapshot.errors.length > 0 && (
        <div className="chat-error-card" style={{ marginBottom: '12px' }}>
          <strong>Malformed skills ({snapshot.errors.length})</strong>
          {snapshot.errors.map((err) => (
            <div key={err.filePath} className="muted" style={{ fontSize: '12px' }}>
              {err.filePath}: {err.message}
            </div>
          ))}
        </div>
      )}

      <div className="skills-list" data-testid="skills-list" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {filtered.length === 0 ? (
          <div className="muted" style={{ padding: '16px 0' }}>
            No skills found. Add a folder with SKILL.md under userData/skills or &lt;project&gt;/.omni/skills.
          </div>
        ) : (
          filtered.map((skill) => (
            <div
              key={skill.id}
              className="provider-card-row"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <Sparkles size={13} className="accent-text" />
                  <strong>{skill.name}</strong>
                  <span className="pill-neutral">{skill.source}</span>
                  {skill.source === 'builtin' && <span className="pill-ok">Built-in</span>}
                  {!skill.trusted && <span className="pill-warn">Needs review</span>}
                  {skill.trusted && skill.enabled && skill.active && <span className="pill-ok">Enabled</span>}
                  {skill.trusted && !skill.enabled && <span className="pill-neutral">Disabled</span>}
                  {skill.shadowedBy && (
                    <span className="muted" style={{ fontSize: '11.5px' }}>
                      shadowed by {skill.shadowedBy}
                    </span>
                  )}
                </div>
                <div className="muted" style={{ fontSize: '12.5px', marginTop: '4px' }}>
                  {skill.description}
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {!skill.trusted ? (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setReviewSkill(skill)}
                    data-testid={`skill-review-btn-${skill.name}`}
                  >
                    <ShieldAlert size={13} />
                    <span>Review & Enable</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setReviewSkill(skill)}
                    >
                      <FileCode2 size={13} />
                      <span>Inspect</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() =>
                        void window.omni.skills
                          .setEnabled({ name: skill.name, enabled: !skill.enabled })
                          .then(setSnapshot)
                      }
                      data-testid={`skill-toggle-btn-${skill.name}`}
                    >
                      {skill.enabled ? 'Disable' : 'Enable'}
                    </button>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {reviewSkill && (
        <div
          className="chat-action-card"
          style={{ marginTop: '16px' }}
          data-testid="skill-review-panel"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>
              Security Review: {reviewSkill.name} ({reviewSkill.source})
            </strong>
            <button type="button" className="btn-secondary" onClick={() => setReviewSkill(null)}>
              Close
            </button>
          </div>

          <div className="muted mono" style={{ fontSize: '11.5px' }}>
            Folder: {reviewSkill.dirPath}
          </div>

          {reviewSkill.securityFlags.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '6px' }}>
              <strong style={{ fontSize: '12.5px', color: '#fbbf24' }}>
                Security flags ({reviewSkill.securityFlags.length})
              </strong>
              {reviewSkill.securityFlags.map((flag, idx) => (
                <div key={`${flag.category}-${idx}`} className="mono" style={{ fontSize: '12px' }}>
                  [{flag.severity}] {flag.category}: {flag.detail}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px' }}>
              <CheckCircle2 size={14} className="accent-text" />
              <span>No suspicious patterns detected.</span>
            </div>
          )}

          {reviewSkill.supportingFiles.length > 0 && (
            <div style={{ fontSize: '12px' }}>
              <strong>Supporting files:</strong>{' '}
              <span className="mono">{reviewSkill.supportingFiles.join(', ')}</span>
            </div>
          )}

          {reviewSkill.licenseText && (
            <div style={{ fontSize: '12px' }}>
              <strong>License:</strong> {reviewSkill.licenseText.slice(0, 300)}
            </div>
          )}

          <pre
            className="mono"
            style={{
              maxHeight: '220px',
              overflow: 'auto',
              padding: '10px',
              borderRadius: '8px',
              background: 'rgba(0, 0, 0, 0.35)',
              fontSize: '12px',
              whiteSpace: 'pre-wrap',
            }}
          >
            {reviewSkill.rawMarkdown}
          </pre>

          {!reviewSkill.trusted && (
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn-primary"
                onClick={async () => {
                  const snap = await window.omni.skills.trustAndEnable({
                    dirPath: reviewSkill.dirPath,
                    name: reviewSkill.name,
                  });
                  setSnapshot(snap);
                  setReviewSkill(null);
                }}
                data-testid="skill-enable-btn"
              >
                Enable
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
