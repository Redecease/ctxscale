import fs from 'node:fs';
import path from 'node:path';

export function readTextFile(absPath: string): string {
  const text = fs.readFileSync(absPath, 'utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function isFile(absPath: string): boolean {
  try {
    return fs.statSync(absPath).isFile();
  } catch {
    return false;
  }
}

export function isDirectory(absPath: string): boolean {
  try {
    return fs.statSync(absPath).isDirectory();
  } catch {
    return false;
  }
}

export function safeRealpath(absPath: string): string {
  try {
    return fs.realpathSync.native(absPath);
  } catch {
    return path.resolve(absPath);
  }
}

export function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

export function isOutsideRoot(absPath: string, root: string): boolean {
  const rel = path.relative(root, absPath);
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

/** Path relative to root using forward slashes, or null when outside root. */
export function relativeInside(absPath: string, root: string): string | null {
  const rel = path.relative(root, absPath);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return toPosix(rel) || '.';
}

/** Display path for a file: relative to root, ~/... for home files, or absolute POSIX style. */
export function displayPath(absPath: string, root: string, homeDir: string): string {
  const inside = relativeInside(absPath, root);
  if (inside !== null) return inside;
  const relHome = path.relative(homeDir, absPath);
  if (relHome === '..' || relHome.startsWith(`..${path.sep}`) || path.isAbsolute(relHome)) {
    return toPosix(path.resolve(absPath));
  }
  return `~/${toPosix(relHome)}`;
}

/** Recursively collect files with a given extension, sorted lexically. Symlinked directories are followed with a loop guard. */
export function walkFiles(dir: string, options: { suffix?: string; prefix?: string } = {}): string[] {
  if (!isDirectory(dir)) return [];
  const out: string[] = [];
  const visited = new Set<string>();
  const visit = (current: string): void => {
    const real = safeRealpath(current);
    if (visited.has(real)) return;
    visited.add(real);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (entry.isSymbolicLink()) {
        if (isDirectory(full)) {
          visit(full);
          continue;
        }
        if (!isFile(full)) continue;
      } else if (!entry.isFile()) {
        continue;
      }
      if (options.suffix && !entry.name.endsWith(options.suffix)) continue;
      if (options.prefix && !entry.name.startsWith(options.prefix)) continue;
      out.push(full);
    }
  };
  visit(dir);
  return out.sort((a, b) => (toPosix(a) < toPosix(b) ? -1 : toPosix(a) > toPosix(b) ? 1 : 0));
}

/** Direct child entries of a directory, sorted. Returns empty on failure. */
export function readDirSorted(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch {
    return [];
  }
}

/** Resolve an @import specifier the way Claude Code documents: relative to the importing file, ~ allowed. */
export function resolveImportPath(specifier: string, importerAbs: string, homeDir: string): string {
  let spec = specifier;
  if (spec === '~') return path.resolve(homeDir);
  if (spec.startsWith('~/') || spec.startsWith('~\\')) {
    return path.resolve(homeDir, spec.slice(2));
  }
  if (/^[A-Za-z]:[\\/]/.test(spec) || path.isAbsolute(spec)) {
    return path.resolve(spec);
  }
  return path.resolve(path.dirname(importerAbs), spec);
}

/** Resolve an @import specifier relative to an arbitrary base directory (used for trace and user rules). */
export function resolveAgainst(baseDir: string, target: string): string {
  return path.resolve(baseDir, target);
}
