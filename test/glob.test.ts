import { describe, expect, it } from 'vitest';
import { anyGlobMatch, expandBraces, matchGlob, validateGlob } from '../src/core/glob.js';

describe('glob matcher (Claude Code path rule semantics)', () => {
  it.each([
    ['**/*.ts', 'a.ts', true],
    ['**/*.ts', 'src/a.ts', true],
    ['**/*.ts', 'src/deep/a.ts', true],
    ['**/*.ts', 'src/a.tsx', false],
    ['src/**/*', 'src/x', true],
    ['src/**/*', 'src/a/b/c', true],
    ['src/**/*', 'src', false],
    ['src/**/*', 'other/x', false],
    ['*.md', 'README.md', true],
    ['*.md', 'docs/a.md', true],
    ['*.md', 'docs/a.txt', false],
    ['/*.md', 'README.md', true],
    ['/*.md', 'docs/a.md', false],
    ['src/components/*.tsx', 'src/components/App.tsx', true],
    ['src/components/*.tsx', 'src/components/deep/App.tsx', false],
    ['src/**/*.{ts,tsx}', 'src/a.ts', true],
    ['src/**/*.{ts,tsx}', 'src/deep/a.tsx', true],
    ['src/**/*.{ts,tsx}', 'src/deep/a.js', false],
    ['src/**/test/**/*.ts', 'src/test/a.ts', true],
    ['src/**/test/**/*.ts', 'src/x/test/y/a.ts', true],
    ['src/**', 'src/a/b', true],
    ['**', 'anything/at/all', true],
    ['[ab].txt', 'a.txt', true],
    ['[ab].txt', 'c.txt', false],
    ['[!a].txt', 'b.txt', true],
    ['[!a].txt', 'a.txt', false],
    ['file?.md', 'file1.md', true],
    ['file?.md', 'file10.md', false],
    ['./src/*.ts', 'src/a.ts', true],
    ['src/\\*.ts', 'src/*.ts', true],
    ['src/\\*.ts', 'src/a.ts', false],
  ])('%s vs %s → %s', (pattern, target, expected) => {
    expect(matchGlob(pattern, target)).toBe(expected);
  });

  it('supports literal escaped brackets, as documented', () => {
    const escaped = String.raw`photos \[2024/**`;
    expect(validateGlob(escaped)).toBeNull();
    expect(matchGlob(escaped, 'photos [2024/party/a.jpg')).toBe(true);
    expect(matchGlob(escaped, 'photos 2024/a.jpg')).toBe(false);
  });

  it('rejects invalid brace and bracket patterns', () => {
    expect(validateGlob('photos [2024/**')).not.toBeNull();
    expect(validateGlob('photos [2024/**')).toContain('Unterminated character class');
    expect(matchGlob('photos [2024/**', 'photos [2024/a.jpg')).toBe(false);
    expect(validateGlob('')).not.toBeNull();
    expect(validateGlob('abc\\')).not.toBeNull();
  });

  it('expands nested brace groups and enforces the 1,000 pattern budget', () => {
    expect(expandBraces('{a,b}/{c,d}.ts').sort()).toEqual(['a/c.ts', 'a/d.ts', 'b/c.ts', 'b/d.ts']);
    expect(expandBraces('src/**/*.{ts,tsx}')).toHaveLength(2);
    expect(expandBraces('no/braces/here')).toEqual(['no/braces/here']);
    expect(expandBraces('{single}')).toEqual(['{single}']);
    const huge = '{a,b}'.repeat(11);
    expect(expandBraces(huge).length).toBeGreaterThan(1000);
    expect(validateGlob(huge)).toContain('1,000');
  });

  it('normalizes Windows separators and reports matching patterns', () => {
    expect(matchGlob('src/**/*.ts', 'src\\api\\users.ts')).toBe(true);
    expect(anyGlobMatch(['docs/**', 'src/**/*.ts', '**/*.tsx'], 'src/api/users.ts')).toEqual(['src/**/*.ts']);
  });
});
