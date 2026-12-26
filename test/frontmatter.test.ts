import { describe, expect, it } from 'vitest';
import { parseFrontmatter, getStringField, getBooleanField } from '../src/core/frontmatter.js';

describe('frontmatter parser', () => {
  it('returns no frontmatter when the file does not start with ---', () => {
    const parsed = parseFrontmatter('# Title\n\nBody');
    expect(parsed.present).toBe(false);
    expect(parsed.body).toBe('# Title\n\nBody');
    expect(parsed.bodyStartLine).toBe(1);
  });

  it('parses rules paths as a block list, inline list, or comma-separated scalar', () => {
    const block = parseFrontmatter('---\npaths:\n  - "src/api/**/*.ts"\n  - lib/**/*.{ts,tsx}\n---\n# API\n');
    expect(block.closed).toBe(true);
    expect(block.pathsKeyPresent).toBe(true);
    expect(block.pathsError).toBeUndefined();
    expect(block.paths).toEqual(['src/api/**/*.ts', 'lib/**/*.{ts,tsx}']);
    expect(block.body).toBe('# API\n');
    expect(block.bodyStartLine).toBe(6);

    const inline = parseFrontmatter('---\npaths: ["src/**/*.ts", \'lib/**\']\n---\nBody');
    expect(inline.paths).toEqual(['src/**/*.ts', 'lib/**']);

    const comma = parseFrontmatter('---\npaths: src/**/*.ts, lib/**/*.ts\n---\nBody');
    expect(comma.paths).toEqual(['src/**/*.ts', 'lib/**/*.ts']);

    const quotedComma = parseFrontmatter('---\npaths: "src/**/*.ts, lib/**/*.ts"\n---\nBody');
    expect(quotedComma.paths).toEqual(['src/**/*.ts', 'lib/**/*.ts']);

    const braces = parseFrontmatter('---\npaths: src/**/*.{ts,tsx}\n---\nBody');
    expect(braces.paths).toEqual(['src/**/*.{ts,tsx}']);

    const withComment = parseFrontmatter('---\npaths:\n  # api rules\n  - "src/api/**"\n---\nBody');
    expect(withComment.paths).toEqual(['src/api/**']);
    expect(withComment.pathsError).toBeUndefined();
  });

  it('treats empty paths as no scoping and flags invalid paths', () => {
    expect(parseFrontmatter('---\npaths: []\n---\nBody').paths).toEqual([]);
    expect(parseFrontmatter('---\npaths:\n---\nBody').paths).toEqual([]);
    expect(parseFrontmatter('---\npaths: "src/**/*.ts\n---\nBody').pathsError).toContain('Unterminated');
    expect(parseFrontmatter('---\npaths: ["a", ]\n---\nBody').paths).toEqual(['a']);
    expect(parseFrontmatter('---\npaths: ["a", "b"\n---\nBody').pathsError).toContain('Unterminated inline list');
    expect(parseFrontmatter('---\npaths: ["a", ""]\n---\nBody').pathsError).toContain('empty pattern');
    expect(parseFrontmatter('---\npaths: |\n  src/**\n---\nBody').pathsError).toContain('block scalar');
    expect(
      parseFrontmatter('---\npaths:\n  nested: value\n---\nBody').pathsError,
    ).toContain('list');
  });

  it('flags unterminated frontmatter and leaves the body untouched', () => {
    const parsed = parseFrontmatter('---\npaths:\n  - src/**\n# Missing close');
    expect(parsed.present).toBe(true);
    expect(parsed.closed).toBe(false);
    expect(parsed.errors[0]).toContain('Unterminated');
    expect(parsed.body).toContain('# Missing close');
    expect(parsed.bodyStartLine).toBe(1);
  });

  it('parses skill fields, booleans, quotes, folded descriptions, and comments', () => {
    const parsed = parseFrontmatter(
      [
        '---',
        'name: deploy',
        'description: >-',
        '  Deploy the app safely.',
        '  Use when the user asks to ship a release.',
        'when_to_use: "ship: production"',
        'disable-model-invocation: true # manual only',
        'user-invocable: false',
        "argument-hint: '[env]'",
        '---',
        '# Body',
      ].join('\n'),
    );
    expect(parsed.closed).toBe(true);
    expect(parsed.errors).toEqual([]);
    expect(getStringField(parsed, 'name')).toBe('deploy');
    expect(getStringField(parsed, 'description')).toBe('Deploy the app safely. Use when the user asks to ship a release.');
    expect(getStringField(parsed, 'when_to_use')).toBe('ship: production');
    expect(getBooleanField(parsed, 'disable-model-invocation')).toBe(true);
    expect(getBooleanField(parsed, 'user-invocable')).toBe(false);
    expect(getStringField(parsed, 'argument-hint')).toBe('[env]');
    expect(parsed.body).toBe('# Body');
    expect(parsed.fields.description).not.toBe(true);
  });

  it('ignores unknown nested mappings and keeps parsing later keys', () => {
    const parsed = parseFrontmatter(
      ['---', 'hooks:', '  PreToolUse:', '    - matcher: Bash', 'description: Still parsed', 'metadata:', '  owner: team', 'name: x', '---', 'Body'].join('\n'),
    );
    expect(getStringField(parsed, 'description')).toBe('Still parsed');
    expect(getStringField(parsed, 'name')).toBe('x');
    expect(parsed.closed).toBe(true);
  });

  it('keeps body character offsets aligned with removedChars', () => {
    const raw = '---\nname: x\n---\nBody line\n';
    const parsed = parseFrontmatter(raw);
    expect(raw.slice(parsed.removedChars)).toBe(parsed.body);
  });
});
