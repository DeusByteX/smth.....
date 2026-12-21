import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  Stethoscope,
  XCircle,
} from 'lucide-react';
import type { DoctorReport } from '../../main/doctor';

export function DiagnosticsView() {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [copied, setCopied] = useState(false);

  const handleRun = async () => {
    setRunning(true);
    try {
      const res = await window.omni.doctor.run();
      setReport(res);
    } finally {
      setRunning(false);
    }
  };

  const handleCopy = async () => {
    if (!report) return;
    await navigator.clipboard.writeText(report.reportText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="settings-card" data-testid="diagnostics-view">
      <div className="settings-card-header space-between">
        <div className="header-left">
          <Stethoscope size={15} />
          <h2>System &amp; Connection Doctor</h2>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          {report && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleCopy()}
              data-testid="doctor-copy-btn"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? 'Copied' : 'Copy diagnostics'}</span>
            </button>
          )}
          <button
            type="button"
            className="btn-primary"
            disabled={running}
            onClick={() => void handleRun()}
            data-testid="doctor-run-btn"
          >
            <RefreshCw size={13} />
            <span>{running ? 'Running checks…' : 'Run checks'}</span>
          </button>
        </div>
      </div>

      {!report ? (
        <div className="empty-state-sm">
          Click <strong>Run checks</strong> to verify network reachability, clock sync, OS keychain, folder permissions, Git, ripgrep, shells, and configured providers.
        </div>
      ) : (
        <div className="doctor-list" data-testid="doctor-checks-list">
          {report.checks.map((c) => (
            <div key={c.id} className={`doctor-row ${c.status}`}>
              <div className="doctor-row-left">
                {c.status === 'pass' && <CheckCircle2 size={15} className="ok-text shrink-0" />}
                {c.status === 'warn' && <AlertTriangle size={15} className="warn-icon shrink-0" />}
                {c.status === 'fail' && <XCircle size={15} className="err-text shrink-0" />}
                <div>
                  <div className="doctor-label">{c.label}</div>
                  <div className="doctor-summary">{c.summary}</div>
                  {c.suggestion && (
                    <div className="doctor-fix">Fix: {c.suggestion}</div>
                  )}
                </div>
              </div>
              <span className={`doctor-pill ${c.status}`}>{c.status}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
