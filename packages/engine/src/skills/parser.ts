import type { SkillFrontmatter } from './types';

export const MAX_SKILL_FILE_BYTES = 256_000;
export const MAX_SKILL_NAME_LENGTH = 60;

export type ParseSkillResult =
  | { ok: true; frontmatter: SkillFrontmatter; body: string }
  | { ok: false; error: string };

function stripQuotes(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseInlineArray(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((s) => stripQuotes(s))
    .filter(Boolean);
}

function parseFrontmatterYaml(yamlText: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  const lines = yamlText.split(/\r?\n/);
  let currentListKey: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (trimmed.startsWith('- ') && currentListKey) {
      const existing = Array.isArray(out[currentListKey]) ? (out[currentListKey] as string[]) : [];
      existing.push(stripQuotes(trimmed.slice(2)));
      out[currentListKey] = existing;
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      throw new Error(`Invalid YAML line ${i + 1}: "${trimmed}"`);
    }

    const key = line.slice(0, colonIdx).trim();
    const rawVal = line.slice(colonIdx + 1).trim();
    if (!key) {
      throw new Error(`Empty YAML key on line ${i + 1}`);
    }

    if (rawVal === '') {
      currentListKey = key;
      out[key] = [];
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      currentListKey = null;
      out[key] = parseInlineArray(rawVal);
    } else {
      currentListKey = null;
      out[key] = stripQuotes(rawVal);
    }
  }
  return out;
}

function toStringArray(val: string | string[] | undefined): string[] | undefined {
  if (val === undefined) return undefined;
  if (Array.isArray(val)) return val.map((v) => v.trim()).filter(Boolean);
  if (!val.trim()) return [];
  return val
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

export function parseSkillMarkdown(raw: string, filePath = 'SKILL.md'): ParseSkillResult {
  if (Buffer.byteLength(raw, 'utf8') > MAX_SKILL_FILE_BYTES) {
    return {
      ok: false,
      error: `${filePath} exceeds maximum size of ${MAX_SKILL_FILE_BYTES} bytes.`,
    };
  }

  const normalized = raw.replace(/^\uFEFF/, '');
  const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return {
      ok: false,
      error: `${filePath} is missing valid YAML frontmatter delimited by ---.`,
    };
  }

  let fields: Record<string, string | string[]>;
  try {
    fields = parseFrontmatterYaml(match[1]);
  } catch (err) {
    return {
      ok: false,
      error: `${filePath} frontmatter error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const name = typeof fields.name === 'string' ? fields.name.trim() : '';
  if (!name) {
    return { ok: false, error: `${filePath} frontmatter requires a non-empty "name".` };
  }
  if (name.length > MAX_SKILL_NAME_LENGTH) {
    return {
      ok: false,
      error: `${filePath} "name" exceeds ${MAX_SKILL_NAME_LENGTH} characters (${name.length}).`,
    };
  }
  if (/[\s/\\]/.test(name)) {
    return {
      ok: false,
      error: `${filePath} "name" cannot contain spaces or slashes ("${name}").`,
    };
  }

  const description = typeof fields.description === 'string' ? fields.description.trim() : '';
  if (!description) {
    return { ok: false, error: `${filePath} frontmatter requires a non-empty "description".` };
  }

  const frontmatter: SkillFrontmatter = {
    name,
    description,
    version: typeof fields.version === 'string' && fields.version.trim() ? fields.version.trim() : undefined,
    license: typeof fields.license === 'string' && fields.license.trim() ? fields.license.trim() : undefined,
    author: typeof fields.author === 'string' && fields.author.trim() ? fields.author.trim() : undefined,
    platforms: toStringArray(fields.platforms),
    tools: toStringArray(fields.tools),
    tags: toStringArray(fields.tags),
  };

  return {
    ok: true,
    frontmatter,
    body: match[2].trim(),
  };
}
