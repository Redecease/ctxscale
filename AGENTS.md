# ctxscale contributor guide

ctxscale is a zero-runtime-dependency TypeScript CLI (`src/`) with Vitest tests (`test/`), docs in `docs/`, and a static site in `site/`. It measures instruction loading for Claude Code, Codex, OpenCode, Cursor, Gemini CLI, GitHub Copilot and portable AGENTS.md setups.

## Commands

- Build: `npm run build` (compiles `src/` to `dist/`, CLI entry `dist/cli.js`).
- Typecheck and tests: `npm run typecheck` and `npm test`, or one file with `npx vitest run test/harness-codex.test.ts`.
- Rule docs: `npm run docs:rules` after changing metadata in `src/core/rules.ts`.
- Demo report and site bundle: `npm run example:report` and `npm run site:demo`.

## Conventions

- Use ESM imports ending in `.js` in TypeScript source files.
- Keep `src/core/` free of Node APIs so the browser demo can reuse it. Harness adapters live in `src/harnesses/` and receive a context from `src/harnesses/loader.ts`.
- Label token numbers as estimates; all estimates use `estimateTokens` (chars ÷ 4).
- Add a test for every new rule or adapter behavior, including a false-positive guard.
- Never put real credentials in fixtures. Use placeholders such as `sk-ant-api03-EXAMPLE...`.
- Update `docs/HARNESSES.md` when an adapter starts or stops measuring something.
- Keep the root `AGENTS.md` and `docs/HARNESSES.md` in sync with public docs and the `package.test.ts` documentation checks.
