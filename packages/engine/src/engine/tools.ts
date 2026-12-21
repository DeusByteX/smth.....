import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveWorkspacePath } from './pathGuard';
import { redactSecrets } from '../shared/redact';
import { buildSafeCommandEnv } from '../skills/security';
import type { SkillRecord } from '../skills/types';

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface StagedEditRequest {
  toolName: 'write_file' | 'edit_file';
  relativePath: string;
  absolutePath: string;
  proposedContent: string;
  signal: AbortSignal;
}

export interface WriteGateRequest {
  toolName: 'write_file' | 'edit_file';
  relativePath: string;
  signal: AbortSignal;
}

export interface WriteGateResult {
  allowed: boolean;
  reason?: string;
  workspaceRoot?: string;
}

export interface ToolContext {
  workspaceRoot: string;
  signal: AbortSignal;
  secretsToRedact?: string[];
  onCommandOutput?: (chunk: string) => void;
  onStageEdit?: (req: StagedEditRequest) => Promise<ToolExecutionResult>;
  onBeforeWrite?: (req: WriteGateRequest) => Promise<WriteGateResult>;
  onBeforeCommand?: (command: string, cwd: string, signal: AbortSignal) => Promise<{ allowed: boolean; reason?: string }>;
  onRunBackgroundCommand?: (req: { command: string; cwd: string; signal: AbortSignal }) => Promise<{ ok: boolean; output: string; url?: string; processId?: string }>;
  onServeFolder?: (req: { relativePath: string; signal: AbortSignal }) => Promise<{ ok: boolean; output: string; url?: string; processId?: string }>;
  onListProcesses?: () => Promise<Array<{ id: string; kind: string; label: string; port?: number; url?: string; status: string; uptimeMs: number; logTail?: string }>>;
  onUseSkill?: (name: string) => Promise<{ ok: boolean; output: string; skill?: SkillRecord }>;
  allowedSkillDirs?: string[];
}

export interface ToolExecutionResult {
  ok: boolean;
  output: string;
  filePath?: string;
  relativePath?: string;
}

/**
 * Slim tool schemas designed to keep system prompt + tools well under 2k tokens.
 */
export const CORE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a UTF-8 text file in the workspace. Optionally specify 1-based startLine and endLine.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Workspace-relative file path' },
          startLine: { type: 'integer', description: '1-based start line' },
          endLine: { type: 'integer', description: '1-based end line (inclusive)' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a file in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Workspace-relative file path' },
          content: { type: 'string', description: 'Full file content' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace an exact unique substring in an existing workspace file.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Workspace-relative file path' },
          target: { type: 'string', description: 'Exact existing text to replace' },
          replacement: { type: 'string', description: 'Replacement text' },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and directories under a workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory path (defaults to workspace root)' },
          maxEntries: { type: 'integer', description: 'Max entries to return (default 100)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Search text across workspace files using ripgrep.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search pattern' },
          path: { type: 'string', description: 'Optional subdirectory to search' },
          maxResults: { type: 'integer', description: 'Max matching lines (default 50)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Run a shell command inside the workspace root.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Command to execute' },
          timeoutMs: { type: 'integer', description: 'Timeout in ms (default 30000)' },
          background: { type: 'boolean', description: 'Run long-lived dev server or watcher in background' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_plan',
      description: 'Update the task/todo list shown in the Omni AI Activity panel.',
      parameters: {
        type: 'object',
        properties: {
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                status: { type: 'string', enum: ['pending', 'in_progress', 'done'] },
              },
              required: ['title', 'status'],
            },
          },
        },
        required: ['tasks'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'serve_folder',
      description: 'Start a built-in static HTTP server on a free port for a workspace folder and return the live URL.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Workspace-relative folder path (defaults to ".")' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_url',
      description: 'GET a URL with timeout and return HTTP status code, timing, and first 200 bytes.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'HTTP or HTTPS URL to check' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_processes',
      description: 'List app-managed background servers and processes with pid, port, status, uptime, and log tail.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'use_skill',
      description: 'Load full instructions and folder path for an enabled skill by name.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Exact skill name' },
        },
        required: ['name'],
      },
    },
  },
];

function getRgPath(): string | null {
  const configured = process.env.OMNI_RG_PATH;
  if (configured && fs.existsSync(configured)) {
    return configured;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@vscode/ripgrep') as { rgPath?: string };
    if (mod?.rgPath && fs.existsSync(mod.rgPath)) {
      return mod.rgPath;
    }
  } catch {
    // Fallback handled below
  }
  return null;
}

export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolExecutionResult> {
  const redact = (text: string) => redactSecrets(text, ctx.secretsToRedact);

  try {
    switch (name) {
      case 'read_file': {
        const rawPath = String(args.path ?? '');
        let fullPath: string;
        const skillMatch = ctx.allowedSkillDirs?.find((dir) => {
          const resolved = path.resolve(dir, rawPath);
          return resolved === dir || resolved.startsWith(dir + path.sep);
        });
        if (path.isAbsolute(rawPath) && ctx.allowedSkillDirs?.some((dir) => path.resolve(rawPath).startsWith(path.resolve(dir) + path.sep))) {
          fullPath = path.resolve(rawPath);
        } else if (skillMatch && !fs.existsSync(path.resolve(ctx.workspaceRoot, rawPath))) {
          fullPath = path.resolve(skillMatch, rawPath);
        } else {
          fullPath = resolveWorkspacePath(ctx.workspaceRoot, rawPath);
        }
        const content = fs.readFileSync(fullPath, 'utf8');
        const lines = content.split(/\r?\n/);
        const start = args.startLine ? Math.max(1, Number(args.startLine)) : 1;
        const end = args.endLine ? Math.min(lines.length, Number(args.endLine)) : lines.length;
        const slice = lines.slice(start - 1, end);
        const numbered = slice.map((line, i) => `${start + i}: ${line}`).join('\n');
        return { ok: true, output: redact(numbered || '(empty file)') };
      }

      case 'write_file': {
        const relPath = String(args.path ?? '');
        const content = String(args.content ?? '');
        if (ctx.onBeforeWrite) {
          const gate = await ctx.onBeforeWrite({
            toolName: 'write_file',
            relativePath: relPath,
            signal: ctx.signal,
          });
          if (!gate.allowed) {
            return { ok: false, output: gate.reason ?? 'Write blocked by workspace/trust policy.' };
          }
          if (gate.workspaceRoot) {
            ctx.workspaceRoot = gate.workspaceRoot;
          }
        }
        const fullPath = resolveWorkspacePath(ctx.workspaceRoot, relPath);
        if (ctx.onStageEdit) {
          const staged = await ctx.onStageEdit({
            toolName: 'write_file',
            relativePath: relPath,
            absolutePath: fullPath,
            proposedContent: content,
            signal: ctx.signal,
          });
          return { ...staged, filePath: fullPath, relativePath: relPath };
        }
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, content, 'utf8');
        return {
          ok: true,
          output: `Wrote ${content.length} bytes to ${fullPath}`,
          filePath: fullPath,
          relativePath: relPath,
        };
      }

      case 'edit_file': {
        const relPath = String(args.path ?? '');
        const target = String(args.target ?? '');
        const replacement = String(args.replacement ?? '');
        if (!target) {
          return { ok: false, output: 'edit_file requires a non-empty target.' };
        }
        if (ctx.onBeforeWrite) {
          const gate = await ctx.onBeforeWrite({
            toolName: 'edit_file',
            relativePath: relPath,
            signal: ctx.signal,
          });
          if (!gate.allowed) {
            return { ok: false, output: gate.reason ?? 'Edit blocked by workspace/trust policy.' };
          }
          if (gate.workspaceRoot) {
            ctx.workspaceRoot = gate.workspaceRoot;
          }
        }
        const fullPath = resolveWorkspacePath(ctx.workspaceRoot, relPath);
        if (!fs.existsSync(fullPath)) {
          return { ok: false, output: `File not found (may have been deleted): ${relPath}` };
        }
        const existing = fs.readFileSync(fullPath, 'utf8');
        const firstIdx = existing.indexOf(target);
        if (firstIdx === -1) {
          return { ok: false, output: `Target text not found in ${relPath}.` };
        }
        if (existing.indexOf(target, firstIdx + target.length) !== -1) {
          return { ok: false, output: `Target text matched multiple locations in ${relPath}; provide more context.` };
        }
        const updated = existing.slice(0, firstIdx) + replacement + existing.slice(firstIdx + target.length);
        if (ctx.onStageEdit) {
          const staged = await ctx.onStageEdit({
            toolName: 'edit_file',
            relativePath: relPath,
            absolutePath: fullPath,
            proposedContent: updated,
            signal: ctx.signal,
          });
          return { ...staged, filePath: fullPath, relativePath: relPath };
        }
        fs.writeFileSync(fullPath, updated, 'utf8');
        return {
          ok: true,
          output: `Updated ${fullPath}`,
          filePath: fullPath,
          relativePath: relPath,
        };
      }

      case 'list_files': {
        const relPath = args.path ? String(args.path) : '.';
        const maxEntries = Math.min(500, Math.max(1, Number(args.maxEntries ?? 100)));
        const fullDir = resolveWorkspacePath(ctx.workspaceRoot, relPath);
        const entries = fs.readdirSync(fullDir, { withFileTypes: true })
          .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
          .slice(0, maxEntries)
          .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
        return { ok: true, output: entries.join('\n') || '(empty directory)' };
      }

      case 'search_files': {
        const query = String(args.query ?? '');
        if (!query) return { ok: false, output: 'search_files requires a query.' };
        const relPath = args.path ? String(args.path) : '.';
        const maxResults = Math.min(200, Math.max(1, Number(args.maxResults ?? 50)));
        const searchDir = resolveWorkspacePath(ctx.workspaceRoot, relPath);
        const rg = getRgPath();

        if (!rg) {
          return { ok: false, output: 'ripgrep binary not available.' };
        }

        const result = await new Promise<ToolExecutionResult>((resolve) => {
          const proc = spawn(
            rg,
            ['--line-number', '--no-heading', '--color', 'never', '--max-count', String(maxResults), '--fixed-strings', query, searchDir],
            { cwd: ctx.workspaceRoot, signal: ctx.signal }
          );
          let stdout = '';
          let stderr = '';
          proc.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
          proc.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
          proc.on('error', (err) => resolve({ ok: false, output: redact(err.message) }));
          proc.on('close', (code) => {
            if (code === 1 && !stdout) {
              resolve({ ok: true, output: 'No matches found.' });
            } else if (code !== 0 && code !== 1) {
              resolve({ ok: false, output: redact(stderr || `ripgrep exited with code ${code}`) });
            } else {
              const lines = stdout.trim().split(/\r?\n/).slice(0, maxResults);
              resolve({ ok: true, output: redact(lines.join('\n') || 'No matches found.') });
            }
          });
        });
        return result;
      }

      case 'run_command': {
        const command = String(args.command ?? '');
        if (!command.trim()) return { ok: false, output: 'run_command requires a command.' };
        const timeoutMs = Math.min(120_000, Math.max(500, Number(args.timeoutMs ?? 30_000)));
        const realRoot = fs.realpathSync(path.resolve(ctx.workspaceRoot));

        if (ctx.onBeforeCommand) {
          const verdict = await ctx.onBeforeCommand(command, realRoot, ctx.signal);
          if (!verdict.allowed) {
            return { ok: false, output: verdict.reason ?? 'Command execution denied by user.' };
          }
        }

        if (args.background && ctx.onRunBackgroundCommand) {
          return await ctx.onRunBackgroundCommand({ command, cwd: realRoot, signal: ctx.signal });
        }

        return await new Promise<ToolExecutionResult>((resolve) => {
          const shell = process.platform === 'win32' ? 'powershell.exe' : 'sh';
          const shellArgs = process.platform === 'win32' ? ['-NoProfile', '-Command', command] : ['-c', command];
          const proc = spawn(shell, shellArgs, {
            cwd: realRoot,
            env: buildSafeCommandEnv(),
            windowsHide: true,
          });

          let combined = '';
          let timedOut = false;
          let aborted = false;

          const timer = setTimeout(() => {
            timedOut = true;
            proc.kill();
          }, timeoutMs);

          const onAbort = () => {
            aborted = true;
            proc.kill();
          };
          ctx.signal.addEventListener('abort', onAbort, { once: true });

          const append = (chunk: Buffer) => {
            const text = redact(chunk.toString('utf8'));
            combined += text;
            if (combined.length > 32_000) {
              combined = combined.slice(-32_000);
            }
            ctx.onCommandOutput?.(text);
          };

          proc.stdout.on('data', append);
          proc.stderr.on('data', append);
          proc.on('error', (err) => {
            clearTimeout(timer);
            ctx.signal.removeEventListener('abort', onAbort);
            resolve({ ok: false, output: redact(err.message) });
          });
          proc.on('close', (code) => {
            clearTimeout(timer);
            ctx.signal.removeEventListener('abort', onAbort);
            if (aborted) {
              resolve({ ok: false, output: 'Command cancelled.' });
            } else if (timedOut) {
              resolve({ ok: false, output: `Command timed out after ${timeoutMs}ms.\n${combined}`.trim() });
            } else {
              resolve({
                ok: code === 0,
                output: `Exit code: ${code ?? -1}\n${combined}`.trim(),
              });
            }
          });
        });
      }

      case 'serve_folder': {
        const relPath = args.path ? String(args.path) : '.';
        if (!ctx.onServeFolder) {
          return { ok: false, output: 'Static server is not configured.' };
        }
        return await ctx.onServeFolder({ relativePath: relPath, signal: ctx.signal });
      }

      case 'check_url': {
        const rawUrl = String(args.url ?? '').trim();
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          return { ok: false, output: `Invalid URL: ${rawUrl}` };
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return { ok: false, output: 'Only http and https URLs are allowed.' };
        }
        const t0 = Date.now();
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        try {
          const res = await fetch(parsed.toString(), { method: 'GET', signal: ctrl.signal });
          const text = await res.text().catch(() => '');
          return {
            ok: res.ok,
            output: `HTTP ${res.status} (${Date.now() - t0}ms)\n${redact(text.slice(0, 200))}`,
          };
        } catch (err) {
          return {
            ok: false,
            output: `Unreachable (${Date.now() - t0}ms): ${err instanceof Error ? err.message : String(err)}`,
          };
        } finally {
          clearTimeout(timer);
        }
      }

      case 'list_processes': {
        if (!ctx.onListProcesses) {
          return { ok: true, output: '[]' };
        }
        const list = await ctx.onListProcesses();
        return { ok: true, output: JSON.stringify(list, null, 2) };
      }

      case 'use_skill': {
        const name = String(args.name ?? '').trim();
        if (!name) return { ok: false, output: 'use_skill requires a skill name.' };
        if (!ctx.onUseSkill) return { ok: false, output: 'Skills are not configured.' };
        const res = await ctx.onUseSkill(name);
        if (res.ok && res.skill && ctx.allowedSkillDirs && !ctx.allowedSkillDirs.includes(res.skill.dirPath)) {
          ctx.allowedSkillDirs.push(res.skill.dirPath);
        }
        return { ok: res.ok, output: res.output };
      }

      case 'update_plan': {
        const raw = args.tasks;
        const count = Array.isArray(raw) ? raw.length : 0;
        return { ok: true, output: `Plan updated (${count} task${count === 1 ? '' : 's'}).` };
      }

      default:
        return { ok: false, output: `Unknown tool: ${name}` };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, output: redact(message) };
  }
}
