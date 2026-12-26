import { maskCode } from './text.js';

export interface ImportOccurrence {
  /** Path to resolve, with escaped spaces unescaped. */
  specifier: string;
  /** Token exactly as written (minus the @ and trailing punctuation). */
  raw: string;
  line: number;
  column: number;
}

const TRAILING_PUNCTUATION = /[.,;:!?)\]}]+$/;

/**
 * Find @path imports the way Claude Code documents them: anywhere outside Markdown code,
 * with backslash-escaped spaces allowed, and not when the path is wrapped in quotes.
 */
export function parseImports(text: string): ImportOccurrence[] {
  const masked = maskCode(text);
  const lines = masked.split('\n');
  const occurrences: ImportOccurrence[] = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex] ?? '';
    for (let i = 0; i < line.length; i++) {
      if (line[i] !== '@') continue;
      const prev = i > 0 ? line[i - 1] ?? '' : '';
      if (prev && /[A-Za-z0-9_@\\]/.test(prev)) continue;
      const first = line[i + 1];
      if (first === undefined || /\s/.test(first) || first === '"' || first === "'") continue;

      let j = i + 1;
      let raw = '';
      while (j < line.length) {
        const ch = line[j] ?? '';
        if (/\s/.test(ch) || ch === '"' || ch === "'" || ch === '`') break;
        if (ch === '\\' && (line[j + 1] === ' ' || line[j + 1] === '\\')) {
          raw += ch + (line[j + 1] ?? '');
          j += 2;
          continue;
        }
        raw += ch;
        j++;
      }
      raw = raw.replace(TRAILING_PUNCTUATION, '');
      if (raw.length === 0) {
        i = j;
        continue;
      }
      const specifier = raw.replace(/\\ /g, ' ').replace(/\\\\/g, '\\');
      occurrences.push({ specifier, raw, line: lineIndex + 1, column: i + 1 });
      i = j - 1;
    }
  }
  return occurrences;
}

/**
 * Heuristic used only when an @token does not resolve to a file. Scoped npm package names
 * such as @anthropic-ai/sdk look like imports but are not; this avoids false "missing import"
 * errors for them while still flagging plausible missing file paths.
 */
export function looksLikeFilePath(specifier: string): boolean {
  if (/^(\.{1,2}[\\/]|~[\\/]|\/|[A-Za-z]:[\\/])/.test(specifier)) return true;
  if (specifier.startsWith('~')) return true;
  if (specifier.includes('\\')) return true;
  const last = specifier.split('/').pop() ?? '';
  if (last.includes('.')) return true;
  return /\.(md|markdown|txt|json|ya?ml|toml|ts|tsx|js|jsx|mjs|cjs|py|go|rs|rb|java|kt|swift|c|h|cpp|hpp|cs|php|sh|ps1|sql|xml|html|css|scss|env|ini|cfg|conf|lock)$/i.test(specifier);
}
