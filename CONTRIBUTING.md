# Contributing to ctxscale

Thanks for helping make AI coding agents lighter and sharper. ctxscale is small on purpose: a zero-runtime-dependency CLI, a pure analysis core, and a static site.

## Quick start

Requires Node.js 22 or newer for development (the published CLI supports Node.js 20+).

```bash
npm ci
npm run typecheck
npm test
npm run build
node dist/cli.js scan examples/messy
```

To preview the site and its browser demo:

```bash
npm run site:demo
# open site/index.html, or run: python -m http.server 4173 --directory site
```

## Where things live

| Path | What it does |
| --- | --- |
| `src/core/` | Pure analysis: text and Markdown handling, frontmatter, globs, imports, lint rules, model analysis. No Node APIs, so the browser demo reuses it. |
| `src/scanner.ts` | Filesystem discovery, import resolution, AGENTS.md fallback, assets, structural findings. |
| `src/config.ts` | `ctxscale.config.json` validation and option precedence. |
| `src/cli.ts`, `src/report*.ts` | Argument parsing and pretty, Markdown, GitHub, JSON and HTML output. |
| `test/` | Vitest suites. `test/scanner.test.ts` is the best place to see behavior end to end. |
| `site/` | Static landing page and browser demo sources. |
| `plugins/ctxscale/` | The Claude Code plugin (`/ctxscale:audit`). |

Read `docs/ARCHITECTURE.md` before changing scanning or accounting behavior.

## Adding a lint rule

1. Add metadata (ID, group, default severity, title, description, hint) to `RULE_CATALOG` in `src/core/rules.ts`.
2. Emit it from the right place:
   - content, duplicate, contradiction, vague, secret or empty-file checks live in `src/core/rules.ts`;
   - asset checks live in `lintAssets`;
   - size checks and the budget check live in `src/core/analyze.ts`;
   - filesystem/import/frontmatter checks live in `src/scanner.ts`.
3. Add tests with a realistic fixture. Include at least one false-positive guard.
4. Run `npm run build && npm run docs:rules` to regenerate `docs/RULES.md`.
5. Mention the rule in `README.md` if it introduces a new category.

Rule IDs are `group/kebab-case`. Never renumber or rename an existing ID silently; users configure overrides by ID. Prefer `warning`/`info` unless the issue is clearly broken.

## Changing how context is counted

Token numbers are estimates (`ceil(chars / 4)`); never describe them to users as exact tokens. If you change what is counted, update:

- tests in `test/scanner.test.ts` that assert totals;
- the "What ctxscale measures" table in `README.md`;
- the HTML report and landing page copy if user-facing claims change.

Good changes include aligning with documented Claude Code behavior (link the docs page in your PR) and reducing false positives.

## Ideas that would genuinely help

- More contradiction detectors with strong false-positive tests (for example framework-specific conventions).
- A SARIF output format for GitHub code scanning.
- Edge cases for nested rules, symlinks, Windows paths and CRLF files.
- A VS Code task or pre-commit hook recipe that people actually use.
- Clearer reports: fewer words, better grouping, keyboard-accessible HTML.

Open an issue before starting anything large so we can agree on the shape first.

## Pull requests

- Keep each PR focused. One rule or behavior per PR is ideal.
- Include tests for behavior changes and fixtures for new rules.
- Run `npm run typecheck && npm test && npm run build` before pushing.
- Match the existing style: strict TypeScript, ESM imports ending in `.js`, no runtime dependencies, no telemetry.
- Do not add dependencies unless there is a clear reason; the zero-dependency install is a feature.

## Ground rules

- Be kind and specific in reviews. See `CODE_OF_CONDUCT.md`.
- Never inflate metrics: no purchased stars or downloads, no bot activity, no meaningless PRs. The project is built to earn adoption honestly, and the Claude for Open Source terms explicitly disqualify manipulated metrics.
- Do not include real credentials, private paths, or customer data in issues, fixtures, or screenshots. Use `sk-ant-api03-EXAMPLE...` style placeholders.

## Releasing (maintainers)

See `docs/RELEASING.md` for the version bump, npm publish, GitHub release and site deploy checklist.
