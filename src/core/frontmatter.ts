export type FrontmatterValue = string | string[] | boolean;

export interface ParsedFrontmatter {
  /** True when the file starts with a --- frontmatter fence. */
  present: boolean;
  /** True when the closing --- fence was found and parsed. */
  closed: boolean;
  /** Raw text between the fences (without fences), or null. */
  raw: string | null;
  fields: Record<string, FrontmatterValue>;
  errors: string[];
  /** File content after the frontmatter. Equals the input when no closed frontmatter exists. */
  body: string;
  /** 1-based line number where body starts in the original file. */
  bodyStartLine: number;
  /** Number of characters removed from the start of the file to produce body. */
  removedChars: number;
  pathsKeyPresent: boolean;
  /** Parsed paths when paths is a valid list or comma-separated string. */
  paths?: string[];
  pathsError?: string;
}

const BLOCK_SCALAR = /^[|>][+-]?\d*$/;

function stripYamlComment(value: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote === '"') {
      if (ch === '\\') i++;
      else if (ch === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      if (ch === "'" && value[i + 1] === "'") i++;
      else if (ch === "'") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(value[i - 1] ?? ''))) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value;
}

function splitTopLevel(value: string, delimiter: ','): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let braces = 0;
  let brackets = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i] ?? '';
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < value.length) {
        current += value[i + 1] ?? '';
        i++;
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (quote === "'") {
      current += ch;
      if (ch === "'" && value[i + 1] === "'") {
        current += "'";
        i++;
      } else if (ch === "'") {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '{') braces++;
    if (ch === '}') braces = Math.max(0, braces - 1);
    if (ch === '[') brackets++;
    if (ch === ']') brackets = Math.max(0, brackets - 1);
    if (ch === delimiter && braces === 0 && brackets === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

function unquoteScalar(raw: string): { value: string; error?: string } {
  const value = raw.trim();
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) {
      return { value, error: 'Unterminated double-quoted string' };
    }
    let out = '';
    for (let i = 1; i < value.length - 1; i++) {
      const ch = value[i] ?? '';
      if (ch === '\\' && i + 1 < value.length - 1) {
        const next = value[i + 1] ?? '';
        out += next === 'n' ? '\n' : next === 't' ? '\t' : next;
        i++;
      } else {
        out += ch;
      }
    }
    return { value: out };
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) {
      return { value, error: 'Unterminated single-quoted string' };
    }
    return { value: value.slice(1, -1).replace(/''/g, "'") };
  }
  return { value };
}

function parseInlineArray(raw: string): { value?: string[]; error?: string } {
  const value = raw.trim();
  if (!value.startsWith('[')) return { error: 'Expected an inline list' };
  let quote: '"' | "'" | null = null;
  let close = -1;
  for (let i = 1; i < value.length; i++) {
    const ch = value[i] ?? '';
    if (quote === '"') {
      if (ch === '\\') i++;
      else if (ch === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      if (ch === "'" && value[i + 1] === "'") i++;
      else if (ch === "'") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ']') {
      close = i;
      break;
    }
  }
  if (quote !== null) return { error: 'Unterminated quote in inline list' };
  if (close === -1) return { error: 'Unterminated inline list' };
  const trailing = value.slice(close + 1).trim();
  if (trailing.length > 0) return { error: `Unexpected content after inline list: ${trailing}` };

  const inner = value.slice(1, close);
  if (inner.trim() === '') return { value: [] };
  const parts = splitTopLevel(inner, ',');
  const items: string[] = [];
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index] ?? '';
    const trimmed = part.trim();
    if (trimmed === '') {
      // Allow a trailing comma, reject empty items in the middle.
      if (index === parts.length - 1) continue;
      return { error: 'Empty item in inline list' };
    }
    const unquoted = unquoteScalar(trimmed);
    if (unquoted.error) return { error: unquoted.error };
    items.push(unquoted.value);
  }
  return { value: items };
}

function parsePathsFromScalar(value: string): { paths?: string[]; error?: string } {
  const trimmed = value.trim();
  if (trimmed === '') return { paths: [] };
  let parts: string[];
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    // A quoted scalar such as "src/**/*.ts, lib/**/*.ts" is a comma-separated string.
    const unquoted = unquoteScalar(trimmed);
    if (unquoted.error) return { error: unquoted.error };
    parts = splitTopLevel(unquoted.value, ',');
  } else {
    parts = splitTopLevel(trimmed, ',');
  }
  const paths: string[] = [];
  for (const piece of parts) {
    const unquoted = unquoteScalar(piece.trim());
    if (unquoted.error) return { error: unquoted.error };
    if (unquoted.value.trim() === '') return { error: 'paths contains an empty pattern' };
    paths.push(unquoted.value.trim());
  }
  return { paths };
}

export function parseFrontmatter(text: string): ParsedFrontmatter {
  const empty: ParsedFrontmatter = {
    present: false,
    closed: false,
    raw: null,
    fields: {},
    errors: [],
    body: text,
    bodyStartLine: 1,
    removedChars: 0,
    pathsKeyPresent: false,
  };

  const firstLineEnd = text.indexOf('\n');
  const firstLine = (firstLineEnd === -1 ? text : text.slice(0, firstLineEnd)).replace(/\r$/, '').replace(/^\uFEFF/, '');
  if (firstLine.trimEnd() !== '---') return empty;

  const lines = text.split('\n');
  let closeIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if ((lines[i] ?? '').replace(/\r$/, '').trimEnd() === '---') {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex === -1) {
    return {
      ...empty,
      present: true,
      closed: false,
      errors: ['Unterminated YAML frontmatter (missing closing ---)'],
    };
  }

  const fmLines = lines.slice(1, closeIndex).map((line) => line.replace(/\r$/, ''));
  const raw = fmLines.join('\n');
  const bodyLines = lines.slice(closeIndex + 1);
  const body = bodyLines.join('\n');
  const bodyStartLine = closeIndex + 2;
  const removedChars = lines.slice(0, closeIndex + 1).join('\n').length + (closeIndex + 1 < lines.length ? 1 : 0);

  const fields: Record<string, FrontmatterValue> = {};
  const errors: string[] = [];
  let pathsKeyPresent = false;
  let paths: string[] | undefined;
  let pathsError: string | undefined;

  let i = 0;
  while (i < fmLines.length) {
    const line = fmLines[i] ?? '';
    const top = /^([A-Za-z0-9_.-]+)\s*:(.*)$/.exec(line);
    if (!top) {
      i++;
      continue;
    }
    const key = top[1] ?? '';
    const restRaw = stripYamlComment(top[2] ?? '');
    const rest = restRaw.trim();
    const isPaths = key === 'paths';
    if (isPaths) pathsKeyPresent = true;

    if (BLOCK_SCALAR.test(rest)) {
      const style = rest[0] === '>' ? 'folded' : 'literal';
      const chomp = rest.includes('-') ? 'strip' : 'clip';
      const blockLines: string[] = [];
      i++;
      while (i < fmLines.length) {
        const next = fmLines[i] ?? '';
        if (next.trim() === '') {
          blockLines.push('');
          i++;
          continue;
        }
        if (!/^\s/.test(next)) break;
        blockLines.push(next);
        i++;
      }
      let indent = Infinity;
      for (const bl of blockLines) {
        if (bl.trim() === '') continue;
        const m = /^(\s*)/.exec(bl);
        indent = Math.min(indent, m?.[1]?.length ?? 0);
      }
      if (!Number.isFinite(indent)) indent = 0;
      const stripped = blockLines.map((bl) => bl.slice(indent));
      let value: string;
      if (style === 'literal') {
        value = stripped.join('\n');
      } else {
        const pieces: string[] = [];
        let paragraph: string[] = [];
        const flush = () => {
          if (paragraph.length > 0) {
            pieces.push(paragraph.join(' '));
            paragraph = [];
          }
        };
        for (const bl of stripped) {
          if (bl.trim() === '') {
            flush();
            pieces.push('');
          } else {
            paragraph.push(bl.trim());
          }
        }
        flush();
        value = pieces.join('\n');
      }
      value = chomp === 'strip' ? value.trimEnd() : value.replace(/\n+$/, '');
      // Folded paragraphs: single newlines became spaces; blank-line paragraphs stay separate.
      fields[key] = value;
      if (isPaths) {
        pathsError = 'paths must be a list or comma-separated string, not a block scalar';
        errors.push(pathsError);
      }
      continue;
    }

    if (rest === '') {
      // Look ahead for a block list or an unknown nested mapping.
      const look: string[] = [];
      let j = i + 1;
      while (j < fmLines.length) {
        const next = fmLines[j] ?? '';
        if (next.trim() === '' || next.trim().startsWith('#')) {
          j++;
          continue;
        }
        if (/^\s/.test(next) || /^-\s/.test(next)) {
          look.push(next);
          j++;
        } else {
          break;
        }
      }
      const listLines = look.filter((l) => /^\s*-\s*/.test(l) || l.trim() === '-');
      if (listLines.length > 0 && listLines.length === look.filter((l) => l.trim() !== '').length) {
        const items: string[] = [];
        let hadError = false;
        for (const itemLine of look) {
          if (itemLine.trim() === '') continue;
          const m = /^\s*-\s*(.*)$/.exec(itemLine);
          const rawItem = stripYamlComment(m?.[1] ?? '').trim();
          const unquoted = unquoteScalar(rawItem);
          if (unquoted.error) {
            errors.push(unquoted.error);
            hadError = true;
            continue;
          }
          if (unquoted.value.trim() === '') {
            if (isPaths) {
              pathsError = 'paths contains an empty pattern';
              errors.push(pathsError);
              hadError = true;
            }
            continue;
          }
          items.push(unquoted.value.trim());
        }
        fields[key] = items;
        if (isPaths) {
          if (hadError) pathsError ??= errors[errors.length - 1] ?? 'Invalid paths';
          else paths = items;
        }
        i = j;
        continue;
      }
      if (listLines.length > 0) {
        // Mixed list and nested content: not a plain string list.
        if (isPaths) {
          pathsError = 'paths must be a list of glob strings';
          errors.push(pathsError);
        }
        i = j;
        continue;
      }
      // Unknown nested mapping (or an empty value such as `paths:`).
      if (look.length > 0) {
        if (isPaths) {
          pathsError = 'paths must be a list or comma-separated string';
          errors.push(pathsError);
        }
        i = j;
        continue;
      }
      fields[key] = '';
      i++;
      if (isPaths) paths = [];
      continue;
    }

    if (rest.startsWith('[')) {
      const parsed = parseInlineArray(rest);
      if (parsed.error) {
        errors.push(parsed.error);
        if (isPaths) pathsError = parsed.error;
        i++;
        continue;
      }
      fields[key] = parsed.value ?? [];
      if (isPaths) {
        if ((parsed.value ?? []).some((item) => item.trim() === '')) {
          pathsError = 'paths contains an empty pattern';
          errors.push(pathsError);
        } else {
          paths = parsed.value ?? [];
        }
      }
      i++;
      continue;
    }

    if (isPaths) {
      const parsed = parsePathsFromScalar(rest);
      if (parsed.error) {
        pathsError = parsed.error;
        errors.push(parsed.error);
      } else {
        paths = parsed.paths;
        fields[key] = parsed.paths ?? [];
      }
      i++;
      continue;
    }

    const unquoted = unquoteScalar(rest);
    if (unquoted.error) {
      errors.push(unquoted.error);
      i++;
      continue;
    }
    if (unquoted.value === 'true') fields[key] = true;
    else if (unquoted.value === 'false') fields[key] = false;
    else fields[key] = unquoted.value;
    i++;
  }

  return {
    present: true,
    closed: true,
    raw,
    fields,
    errors,
    body,
    bodyStartLine,
    removedChars,
    pathsKeyPresent,
    ...(paths !== undefined ? { paths } : {}),
    ...(pathsError !== undefined ? { pathsError } : {}),
  };
}

export function getStringField(fm: ParsedFrontmatter, key: string): string {
  const value = fm.fields[key];
  return typeof value === 'string' ? value : '';
}

export function getBooleanField(fm: ParsedFrontmatter, key: string): boolean {
  return fm.fields[key] === true;
}
