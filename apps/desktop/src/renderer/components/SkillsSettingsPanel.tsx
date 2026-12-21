import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { EnrichedSkillRecord, SkillsSnapshot } from '../../main/skillsManager';

export function SkillsSettingsPanel() {
  const [snapshot, setSnapshot] = useState<SkillsSnapshot>({ skills: [], errors: [], promptTokens: 0 });
  const [reviewSkill, setReviewSkill] = useState<EnrichedSkillRecord | null>(null);
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'builtin' | 'user' | 'project'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'needs-review'>('all');
  const [importSource, setImportSource] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newSkillMd, setNewSkillMd] = useState(
    '---\nname: custom-skill\ndescription: Custom workflow skill\nversion: 1.0.0\nlicense: MIT\ntags: [custom]\n---\n# Custom Skill\nDescribe the steps here.'
  );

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
    if (sourceFilter !== 'all' && s.source !== sourceFilter) return false;
    if (statusFilter === 'enabled' && !(s.trusted && s.enabled)) return false;
    if (statusFilter === 'needs-review' && s.trusted) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      (s.frontmatter.tags ?? []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const handleImport = async () => {
    if (!importSource.trim()) return;
    setFeedback(null);
    try {
      const res = await window.omni.skills.importSkill(importSource.trim());
      setSnapshot(res.snapshot);
      setImportSource('');
      const imported = res.snapshot.skills.find((s) => s.name === res.skillName && s.dirPath === res.destDir);
      if (imported) setReviewSkill(imported);
      setFeedback(`Imported "${res.skillName}" for review.`);
    } catch (err) {
      setFeedback(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCreate = async () => {
    setFeedback(null);
    try {
      const snap = await window.omni.skills.createSkill({ rawMarkdown: newSkillMd, target: 'user' });
      setSnapshot(snap);
      setShowCreate(false);
      setFeedback('Skill saved.');
    } catch (err) {
      setFeedback(`Validation error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="settings-section-stack">
      <div className="settings-toolbar-row" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px' }}>
        <input
          type="text"
          className="settings-input"
          placeholder="Search skills or tags..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: '220px' }}
        />
        <select
          className="settings-input"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}
          style={{ maxWidth: '130px' }}
        >
          <option value="all">All sources</option>
          <option value="builtin">Built-in</option>
          <option value="user">User</option>
          <option value="project">Project</option>
        </select>
        <select
          className="settings-input"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          style={{ maxWidth: '140px' }}
        >
          <option value="all">All status</option>
          <option value="enabled">Enabled</option>
          <option value="needs-review">Needs review</option>
        </select>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void window.omni.skills.reload().then(setSnapshot)}
          data-testid="skills-reload-btn"
        >
          <RefreshCw size={13} />
          <span>Reload</span>
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setShowCreate((v) => !v)}
          data-testid="skills-create-btn"
        >
          <Plus size={13} />
          <span>Create skill</span>
        </button>
        <span className="muted" style={{ fontSize: '12px', marginLeft: 'auto' }}>
          Prompt budget: {snapshot.promptTokens} tokens
        </span>
      </div>

      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '12px' }}>
        <input
          type="text"
          className="settings-input"
          placeholder="Import folder, SKILL.md path, .zip, or GitHub URL..."
          value={importSource}
          onChange={(e) => setImportSource(e.target.value)}
          data-testid="skills-import-input"
        />
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void handleImport()}
          data-testid="skills-import-btn"
        >
          <Upload size={13} />
          <span>Import</span>
        </button>
      </div>

      {feedback && (
        <div className="muted" style={{ fontSize: '12px', marginBottom: '8px' }} data-testid="skills-feedback">
          {feedback}
        </div>
      )}

      {showCreate && (
        <div className="chat-action-card" style={{ marginBottom: '12px' }} data-testid="skills-create-editor">
          <strong>Create / Edit SKILL.md</strong>
          <textarea
            className="settings-input mono"
            rows={8}
            value={newSkillMd}
            onChange={(e) => setNewSkillMd(e.target.value)}
            style={{ width: '100%', fontSize: '12px' }}
          />
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="btn-primary" onClick={() => void handleCreate()} data-testid="skills-save-new-btn">
              Save Skill
            </button>
            <button type="button" className="btn-secondary" onClick={() => setShowCreate(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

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
            No skills match the current filter.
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
                  <span className="muted mono" style={{ fontSize: '11px' }}>
                    {skill.descriptionTokens}+{skill.bodyTokens} tok · used {skill.usageCount}x
                  </span>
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

              <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexShrink: 0 }}>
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <strong>
              Security & Compatibility Review: {reviewSkill.name} ({reviewSkill.source})
            </strong>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  void window.omni.skills
                    .duplicateSkill({ sourceName: reviewSkill.name, newName: `${reviewSkill.name}-copy` })
                    .then((snap) => {
                      setSnapshot(snap);
                      setFeedback(`Duplicated as ${reviewSkill.name}-copy.`);
                    })
                }
              >
                <Copy size={12} />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void window.omni.skills.exportZip(reviewSkill.dirPath)}
              >
                <Download size={12} />
                <span>Export zip</span>
              </button>
              {reviewSkill.source !== 'builtin' && (
                <button
                  type="button"
                  className="btn-danger"
                  onClick={() =>
                    void window.omni.skills.deleteSkill(reviewSkill.dirPath).then((snap) => {
                      setSnapshot(snap);
                      setReviewSkill(null);
                    })
                  }
                >
                  <Trash2 size={12} />
                  <span>Delete</span>
                </button>
              )}
              <button type="button" className="btn-secondary" onClick={() => setReviewSkill(null)}>
                Close
              </button>
            </div>
          </div>

          <div className="muted mono" style={{ fontSize: '11.5px' }}>
            Folder: {reviewSkill.dirPath} · Tokens: {reviewSkill.descriptionTokens} desc / {reviewSkill.bodyTokens} body
          </div>

          <div style={{ fontSize: '12px' }} data-testid="skill-compat-report">
            <strong>Compatibility:</strong> {reviewSkill.compatibility.summary}
            {reviewSkill.compatibility.toolMappings.length > 0 && (
              <div className="mono muted" style={{ fontSize: '11.5px', marginTop: '2px' }}>
                Tool mappings: {reviewSkill.compatibility.toolMappings.map((m) => `${m.hermesName} -> ${m.omniTool}`).join(', ')}
              </div>
            )}
            {reviewSkill.compatibility.hermesPaths.length > 0 && (
              <div className="mono muted" style={{ fontSize: '11.5px' }}>
                Hermes paths: {reviewSkill.compatibility.hermesPaths.join(', ')}
              </div>
            )}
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
                {reviewSkill.compatibility.compatible ? 'Enable' : 'Enable anyway'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
