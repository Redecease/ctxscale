const MAX_BRACE_PATTERNS = 1000;

function escapeRegexChar(ch: string): string {
  return /[.*+?^${}()|[\]\\/]/.test(ch) ? `\\${ch}` : ch;
}

/** Expand the first level of {a,b} groups that contain a top-level comma, recursively. */
export function expandBraces(pattern: string, limit = MAX_BRACE_PATTERNS): string[] {
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch !== '{') continue;

    let depth = 0;
    let close = -1;
    const innerStart = i + 1;
    const commas: number[] = [];
    for (let j = i; j < pattern.length; j++) {
      const c = pattern[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          close = j;
          break;
        }
      } else if (c === ',' && depth === 1) {
        commas.push(j - innerStart);
      }
    }
    if (close === -1 || commas.length === 0) continue;

    const prefix = pattern.slice(0, i);
    const suffix = pattern.slice(close + 1);
    const inner = pattern.slice(innerStart, close);
    const options: string[] = [];
    let start = 0;
    for (const comma of commas) {
      options.push(inner.slice(start, comma));
      start = comma + 1;
    }
    options.push(inner.slice(start));

    const results: string[] = [];
    for (const option of options) {
      for (const expanded of expandBraces(prefix + option + suffix, limit)) {
        results.push(expanded);
        if (results.length > limit) return results;
      }
    }
    return results;
  }
  return [pattern];
}

interface CompiledGlob {
  regex: RegExp;
}

function translate(pattern: string): CompiledGlob | { error: string } {
  if (pattern === '') return { error: 'Empty glob pattern' };
  let p = pattern;
  let anchored = false;

  while (p.startsWith('./')) p = p.slice(2);
  if (p.startsWith('/')) {
    anchored = true;
    p = p.slice(1);
  }
  if (p === '') return { error: 'Empty glob pattern' };

  const hasSlash = p.includes('/');
  if (!anchored && !hasSlash && !p.startsWith('**')) {
    p = `**/${p}`;
  }

  let out = '^';
  let i = 0;
  while (i < p.length) {
    const ch = p[i] ?? '';
    if (ch === '\\') {
      const next = p[i + 1];
      if (next === undefined) return { error: 'Trailing backslash in glob pattern' };
      out += escapeRegexChar(next);
      i += 2;
      continue;
    }
    if (ch === '*') {
      const isDouble = p[i + 1] === '*';
      if (isDouble) {
        const followedBySlash = p[i + 2] === '/';
        if (followedBySlash) {
          out += '(?:.*/)?';
          i += 3;
        } else {
          out += '.*';
          i += 2;
        }
      } else {
        out += '[^/]*';
        i++;
      }
      continue;
    }
    if (ch === '?') {
      out += '[^/]';
      i++;
      continue;
    }
    if (ch === '[') {
      let j = i + 1;
      let negated = false;
      if (p[j] === '!' || p[j] === '^') {
        negated = true;
        j++;
      }
      let content = '';
      if (p[j] === ']') {
        content += '\\]';
        j++;
      }
      let closed = false;
      while (j < p.length) {
        const c = p[j] ?? '';
        if (c === ']') {
          closed = true;
          break;
        }
        if (c === '\\') {
          const next = p[j + 1];
          if (next === undefined) return { error: 'Unterminated character class' };
          content += /[\\\]^[-]/.test(next) ? `\\${next}` : next;
          j += 2;
          continue;
        }
        if (c === '^') content += '\\^';
        else content += c;
        j++;
      }
      if (!closed) return { error: 'Unterminated character class' };
      out += `[${negated ? '^' : ''}${content}]`;
      i = j + 1;
      continue;
    }
    out += escapeRegexChar(ch);
    i++;
  }
  out += '$';
  try {
    return { regex: new RegExp(out) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid glob pattern' };
  }
}

export function validateGlob(pattern: string): string | null {
  const expanded = expandBraces(pattern);
  if (expanded.length > MAX_BRACE_PATTERNS) {
    return 'Brace expansion exceeds the 1,000-pattern budget; Claude Code matches it literally';
  }
  for (const p of expanded) {
    const compiled = translate(p);
    if ('error' in compiled) return compiled.error;
  }
  return null;
}

function normalizeTarget(target: string): string {
  let t = target.replace(/\\/g, '/');
  while (t.startsWith('./')) t = t.slice(2);
  t = t.replace(/^\/+/, '');
  return t;
}

/** Match a path relative to the base directory (forward or backslashes). */
export function matchGlob(pattern: string, relativePath: string): boolean {
  const target = normalizeTarget(relativePath);
  for (const expanded of expandBraces(pattern)) {
    const compiled = translate(expanded);
    if ('error' in compiled) continue;
    if (compiled.regex.test(target)) return true;
  }
  return false;
}

export function anyGlobMatch(patterns: string[], relativePath: string): string[] {
  return patterns.filter((pattern) => matchGlob(pattern, relativePath));
}
