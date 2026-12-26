import { describe, expect, it } from 'vitest';
import {
  countLoadedLines,
  estimateTokens,
  findCodeRanges,
  maskCode,
  splitLines,
  stripHtmlComments,
  oneLine,
} from '../src/core/text.js';
import { parseImports, looksLikeFilePath } from '../src/core/imports.js';

describe('text helpers', () => {
  it('estimates tokens transparently as chars / 4', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('   \n\t ')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('hello world')).toBe(3);
  });

  it('counts loaded lines', () => {
    expect(countLoadedLines('')).toBe(0);
    expect(countLoadedLines('  \n\n')).toBe(0);
    expect(countLoadedLines('one')).toBe(1);
    expect(countLoadedLines('one\n')).toBe(1);
    expect(countLoadedLines('one\ntwo\n')).toBe(2);
    expect(countLoadedLines('one\r\ntwo\r\n')).toBe(2);
    expect(splitLines('a\nb')).toEqual(['a', 'b']);
    expect(oneLine('a\n\n b', 10)).toBe('a b');
  });

  it('finds fenced blocks and inline code spans', () => {
    const text = 'before `inline @code` after\n```ts\nconst a = `x`;\n```\nend';
    const ranges = findCodeRanges(text);
    expect(ranges.map((range) => text.slice(range.start, range.end))).toEqual([
      '`inline @code`',
      '```ts\nconst a = `x`;\n```',
    ]);
    const masked = maskCode(text);
    expect(masked).toContain('before');
    expect(masked).not.toContain('inline @code');
    expect(masked).not.toContain('const a');
    expect(masked.split('\n').length).toBe(text.split('\n').length);
  });

  it('handles tilde fences and multi-backtick inline spans', () => {
    const text = '````\n```\n````\n``@inline``';
    const masked = maskCode(text);
    expect(masked.trim().split('\n').every((line) => line.trim() === '')).toBe(true);
  });

  it('strips HTML comments outside code and preserves line alignment', () => {
    const text = [
      '# Title',
      '<!-- hidden',
      'still hidden -->',
      'Rule: use pnpm.',
      '`<!-- inline code stays -->`',
      '```html',
      '<!-- fenced comment stays -->',
      '```',
      'after',
    ].join('\n');
    const stripped = stripHtmlComments(text);
    expect(stripped.removedChars).toBe('<!-- hidden\nstill hidden -->'.length);
    expect(stripped.text).toContain('Rule: use pnpm.');
    expect(stripped.text).toContain('<!-- fenced comment stays -->');
    expect(stripped.text).toContain('<!-- inline code stays -->');
    expect(stripped.text).not.toContain('still hidden');
    expect(stripped.text.split('\n').length).toBe(text.split('\n').length);
    expect(stripped.commentLines).toEqual([2]);
  });
});

describe('imports parser', () => {
  it('parses documented import syntax and ignores code, quoted wrappers, and emails', () => {
    const text = [
      'See @README.md and @docs/guide.md.',
      'Run `@not-an-import.md` in backticks.',
      '```md',
      '@fenced.md',
      '```',
      '@Design\\ Docs/api.md',
      '@"quoted.md"',
      'Email a@b.com for help.',
      '@~/.claude/prefs.md',
      '(see @docs/paren.md)',
      'Use @anthropic-ai/sdk and @scope/pkg.',
    ].join('\n');
    const imports = parseImports(text);
    expect(imports.map((item) => item.specifier)).toEqual([
      'README.md',
      'docs/guide.md',
      'Design Docs/api.md',
      '~/.claude/prefs.md',
      'docs/paren.md',
      'anthropic-ai/sdk',
      'scope/pkg',
    ]);
    expect(imports[0]).toMatchObject({ line: 1, column: 5 });
    expect(imports[3]).toMatchObject({ line: 9, column: 1 });
  });

  it('does not treat escaped @ or lone @ as imports', () => {
    expect(parseImports('\\@not.md @ @\n')).toEqual([]);
  });

  it('classifies plausible file paths versus scoped package names', () => {
    expect(looksLikeFilePath('./docs/a')).toBe(true);
    expect(looksLikeFilePath('../shared.md')).toBe(true);
    expect(looksLikeFilePath('~/notes.md')).toBe(true);
    expect(looksLikeFilePath('docs/missing.md')).toBe(true);
    expect(looksLikeFilePath('C:/repo/file.txt')).toBe(true);
    expect(looksLikeFilePath('anthropic-ai/sdk')).toBe(false);
    expect(looksLikeFilePath('docs/missing')).toBe(false);
    expect(looksLikeFilePath('@scope/pkg.js')).toBe(true);
  });
});
