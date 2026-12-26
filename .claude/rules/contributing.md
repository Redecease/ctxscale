---
paths:
  - "src/**"
  - "test/**"
  - "scripts/**"
  - "package.json"
  - "docs/RULES.md"
---

# ctxscale contributor guide

ctxscale is a zero-runtime-dependency TypeScript CLI (`src/`) with Vitest tests (`test/`), scripts in `scripts/`, and a static site in `site/`. This rule loads only when Claude works on source, tests, scripts, or rules docs, so it costs nothing at launch.

## Commands

- Build: `npm run build` (compiles `src/` to `dist/`, CLI entry `dist/cli.js`).
- Typecheck: `npm run typecheck`.
- Tests: `npm test`, or `npx vitest run test/scanner.test.ts` while iterating.
- Rule docs: `npm run docs:rules` after `npm run build` when rule metadata changes.
- Browser demo bundle: `npm run site:demo`.

## Conventions

- Use ESM imports ending in `.js` in TypeScript source files.
- Keep pure analysis in `src/core/` free of Node APIs so the browser demo can reuse it.
- Label token numbers as estimates; all estimates go through `estimateTokens` (chars ÷ 4).
- Add a test for every new lint rule or scanner behavior; keep `RULE_CATALOG` in `src/core/rules.ts` as the single source of truth for rule IDs and defaults.
- Never put real credentials in fixtures; use `sk-ant-api03-EXAMPLE...` placeholders.
