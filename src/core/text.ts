export interface Range {
  start: number;
  end: number;
}

export interface StrippedComments {
  /** Comments removed outside Markdown code, with newlines inside comments preserved for line alignment. */
  text: string;
  /** Number of characters removed (comment bodies and delimiters). */
  removedChars: number;
  /** 1-based line numbers where comments were found. */
  commentLines: number[];
}

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** 1-based line number for a character offset. */
export function lineAt(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/** 1-based column for a character offset. */
export function columnAt(text: string, offset: number): number {
  const end = Math.min(offset, text.length);
  const lastNewline = text.lastIndexOf('\n', end - 1);
  return end - lastNewline;
}

export function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  return normalizeNewlines(text).split('\n');
}

export function countLoadedLines(text: string): number {
  if (text.trim().length === 0) return 0;
  const normalized = normalizeNewlines(text).replace(/\n+$/, '');
  return normalized.split('\n').length;
}

/**
 * Rough, transparent token estimate. Anthropic does not publish a local tokenizer for
 * Claude, so ctxscale uses the common chars / 4 heuristic and labels it as an estimate.
 */
export function estimateTokens(text: string): number {
  if (text.trim().length === 0) return 0;
  return Math.ceil(text.length / 4);
}

export function loadedChars(text: string): number {
  return text.trim().length === 0 ? 0 : text.length;
}

function countRun(text: string, index: number, char: string): number {
  let n = 0;
  while (index + n < text.length && text[index + n] === char) n++;
  return n;
}

/** Ranges of fenced code blocks and inline code spans. Offsets refer to the original text. */
export function findCodeRanges(text: string): Range[] {
  const ranges: Range[] = [];
  const lineStarts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') lineStarts.push(i + 1);
  }
  const lines = text.split('\n');

  let open: { char: string; length: number; start: number } | null = null;
  const plainSegments: Range[] = [];
  let segStart = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? '';
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const lineStart = lineStarts[i] ?? 0;
    const lineEnd = lineStart + rawLine.length;
    const trimmed = line.replace(/^ {0,3}/, '');

    if (open) {
      const closeMatch = /^(`{3,}|~{3,})[ \t]*$/.exec(trimmed);
      if (closeMatch && closeMatch[1] && closeMatch[1][0] === open.char && closeMatch[1].length >= open.length) {
        ranges.push({ start: open.start, end: lineEnd });
        open = null;
        segStart = Math.min(lineEnd + 1, text.length);
      }
      continue;
    }

    const openMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (openMatch && openMatch[1]) {
      const fence = openMatch[1];
      const info = openMatch[2] ?? '';
      if (fence[0] === '~' || !info.includes('`')) {
        if (lineStart > segStart) plainSegments.push({ start: segStart, end: lineStart });
        open = { char: fence[0] ?? '`', length: fence.length, start: lineStart };
      }
    }
  }

  if (open) {
    ranges.push({ start: open.start, end: text.length });
  } else if (segStart < text.length) {
    plainSegments.push({ start: segStart, end: text.length });
  }

  // Inline code spans inside non-fenced text.
  for (const segment of plainSegments) {
    const slice = text.slice(segment.start, segment.end);
    let i = 0;
    while (i < slice.length) {
      if (slice[i] !== '`') {
        i++;
        continue;
      }
      const run = countRun(slice, i, '`');
      let j = i + run;
      let found = -1;
      while (j < slice.length) {
        const next = slice.indexOf('`', j);
        if (next === -1) break;
        const nextRun = countRun(slice, next, '`');
        if (nextRun === run) {
          found = next + nextRun;
          break;
        }
        j = next + nextRun;
      }
      if (found !== -1) {
        ranges.push({ start: segment.start + i, end: segment.start + found });
        i = found;
      } else {
        i += run;
      }
    }
  }

  ranges.sort((a, b) => a.start - b.start);
  const merged: Range[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/** Replace Markdown code with spaces so @import scanning never sees code examples. */
export function maskCode(text: string): string {
  const ranges = findCodeRanges(text);
  if (ranges.length === 0) return text;
  // Offsets are UTF-16 code units, matching String.prototype.slice.
  let out = '';
  let cursor = 0;
  for (const range of ranges) {
    out += text.slice(cursor, range.start);
    out += text.slice(range.start, range.end).replace(/[^\r\n]/g, ' ');
    cursor = range.end;
  }
  out += text.slice(cursor);
  return out;
}

/** Remove HTML comments that are outside Markdown code. Line breaks are preserved. */
export function stripHtmlComments(text: string): StrippedComments {
  const codeRanges = findCodeRanges(text);
  let out = '';
  let removedChars = 0;
  const commentLines: number[] = [];

  const processPlain = (segment: string, baseOffset: number): string => {
    let result = '';
    let i = 0;
    while (i < segment.length) {
      const start = segment.indexOf('<!--', i);
      if (start === -1) {
        result += segment.slice(i);
        break;
      }
      result += segment.slice(i, start);
      const close = segment.indexOf('-->', start + 4);
      const end = close === -1 ? segment.length : close + 3;
      const comment = segment.slice(start, end);
      removedChars += comment.length;
      commentLines.push(lineAt(text, baseOffset + start));
      result += comment.replace(/[^\r\n]/g, '');
      i = end;
    }
    return result;
  };

  let cursor = 0;
  for (const range of codeRanges) {
    if (range.start > cursor) out += processPlain(text.slice(cursor, range.start), cursor);
    out += text.slice(range.start, range.end);
    cursor = range.end;
  }
  if (cursor < text.length) out += processPlain(text.slice(cursor), cursor);

  return { text: out, removedChars, commentLines };
}

/** Replace imports and comments in a string for compact single-line log output. */
export function oneLine(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
