import { describe, expect, it } from 'vitest';
import { analyzeDemo, DEMO_BUDGET, DEMO_WINDOW, SAMPLE_CLEAN, SAMPLE_MESSY } from '../src/demo.js';

describe('browser demo engine', () => {
  it('finds nothing in the clean sample', () => {
    const result = analyzeDemo(SAMPLE_CLEAN);
    expect(result.findings).toEqual([]);
    expect(result.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(result.tokens).toBeGreaterThan(20);
    expect(result.tokens).toBeLessThan(DEMO_BUDGET);
    expect(result.budgetPct).toBeCloseTo((result.tokens / DEMO_BUDGET) * 100, 10);
    expect(result.windowPct).toBeCloseTo((result.tokens / DEMO_WINDOW) * 100, 10);
    expect(result.overBudget).toBe(false);
  });

  it('finds the seeded problems in the messy sample, sorted by severity then line', () => {
    const result = analyzeDemo(SAMPLE_MESSY);
    expect(result.counts).toEqual({ error: 1, warning: 4, info: 1 });
    expect(result.findings).toHaveLength(6);
    expect(result.findings[0]).toMatchObject({ ruleId: 'secret/exposed', severity: 'error' });
    expect(result.findings[result.findings.length - 1]).toMatchObject({ ruleId: 'content/vague', severity: 'info' });
    const ids = result.findings.map((finding) => finding.ruleId);
    expect(ids.filter((id) => id === 'content/contradiction')).toHaveLength(3);
    expect(ids).toContain('content/duplicate');
    // Severity first, then line within each severity.
    expect(result.findings.map((finding) => [finding.severity, finding.line])).toEqual([
      ['error', 19],
      ['warning', 9],
      ['warning', 11],
      ['warning', 13],
      ['warning', 15],
      ['info', 7],
    ]);
    expect(result.findings.some((finding) => finding.message.includes('sk-ant-api03'))).toBe(false);
    expect(result.overBudget).toBe(false);
  });

  it('treats empty input as neutral and flags over-budget text', () => {
    const empty = analyzeDemo('   \n');
    expect(empty).toMatchObject({ tokens: 0, chars: 0, lines: 0, counts: { error: 0, warning: 0, info: 0 }, findings: [] });
    const huge = analyzeDemo(`# Big\n\n${'a'.repeat(20000)}\n`);
    expect(huge.overBudget).toBe(true);
    expect(huge.budgetPct).toBeGreaterThan(100);
  });
});
