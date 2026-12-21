import fs from 'node:fs';
import path from 'node:path';

export class PathSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathSecurityError';
  }
}

function isInsideRoot(realRoot: string, candidate: string): boolean {
  const rel = path.relative(realRoot, candidate);
  if (rel === '') return true;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Resolves a user/model-supplied path inside `workspaceRoot`.
 * Rejects null bytes, `..` traversal, drive-letter escapes, and symlink escapes.
 */
export function resolveWorkspacePath(workspaceRoot: string, targetPath: string): string {
  if (!workspaceRoot) {
    throw new PathSecurityError('Workspace root is not set.');
  }
  if (!targetPath || targetPath.includes('\0')) {
    throw new PathSecurityError('Invalid file path.');
  }

  const realRoot = fs.realpathSync(path.resolve(workspaceRoot));
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(realRoot, targetPath);

  if (!isInsideRoot(realRoot, candidate)) {
    throw new PathSecurityError(`Path escapes workspace root: ${targetPath}`);
  }

  // If the target exists, verify its realpath (resolving symlinks/junctions).
  if (fs.existsSync(candidate)) {
    const realTarget = fs.realpathSync(candidate);
    if (!isInsideRoot(realRoot, realTarget)) {
      throw new PathSecurityError(`Symlink escapes workspace root: ${targetPath}`);
    }
    return realTarget;
  }

  // For new files/directories, walk up to the nearest existing ancestor and verify its realpath.
  let probe = path.dirname(candidate);
  const missingSegments: string[] = [path.basename(candidate)];

  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) {
      throw new PathSecurityError(`Invalid path ancestor: ${targetPath}`);
    }
    missingSegments.unshift(path.basename(probe));
    probe = parent;
  }

  const realAncestor = fs.realpathSync(probe);
  if (!isInsideRoot(realRoot, realAncestor)) {
    throw new PathSecurityError(`Ancestor symlink escapes workspace root: ${targetPath}`);
  }

  return path.join(realAncestor, ...missingSegments);
}
