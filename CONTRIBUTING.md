# Contributing to ctxscale

Thanks for helping make AI coding agents lighter and sharper. ctxscale is small on purpose: a zero-runtime-dependency CLI, a pure analysis core, harness adapters, and a static site.

## Quick start

Requires Node.js 22 or newer for development (the published CLI supports Node.js 20+).

```bash
npm ci
npm run typecheck
npm test
npm run build
node dist/cli.js scan examples/messy
node dist/cli.js harnesses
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
| `src/harness.ts` | Adapter catalog, auto-detection order, project-root chain helpers, harness-specific hints. |
| `src/harnesses/` | One adapter per non-Claude harness and the shared `loader.ts` (`HarnessContext`, `addInstruction`, Gemini imports, JSONC/glob helpers). |
| `src/scanner.ts` | Model building: harness resolution, the Claude Code adapter (memory, rules, imports, assets) and the non-Claude dispatch. |
| `src/config.ts` | `ctxscale.config.json` validation and option precedence. |
| `src/cli.ts`, `src/report*.ts` | Argument parsing and pretty, Markdown, GitHub, JSON and HTML output. |
| `test/` | Vitest suites. `test/scanner.test.ts` shows Claude Code behavior end to end; `test/harness-*.test.ts` cover auto-detection and each adapter. |
| `docs/HARNESSES.md` | The contract for what each adapter measures, its limits and its verification date. |
| `site/` | Static landing page and browser demo sources. |
| `plugins/ctxscale/` | The Claude Code plugin (`/ctxscale:audit`). |

Read `docs/ARCHITECTURE.md` before changing scanning or accounting behavior, and `docs/HARNESSES.md` before changing an adapter.

## Adding a lint rule

1. Add metadata (ID, group, default severity, title, description, hint) to `RULE_CATALOG` in `src/core/rules.ts`.
2. Emit it from the right place:
   - content, duplicate, contradiction, vague, secret or empty-file checks live in `src/core/rules.ts`;
   - asset checks live in `lintAssets` (Claude Code only);
   - size checks and the budget check live in `src/core/analyze.ts`;
   - filesystem/import/frontmatter checks for Claude Code live in `src/scanner.ts`;
   - harness-specific checks live in the adapter under `src/harnesses/` and use a `harness/*` ID.
3. Add tests with a realistic fixture. Include at least one false-positive guard.
4. Run `npm run build && npm run docs:rules` to regenerate `docs/RULES.md`.
5. Mention the rule in `README.md` and `site/index.html` if it introduces a new category.

Rule IDs are `group/kebab-case`. Never renumber or rename an existing ID silently; users configure overrides by ID. Prefer `warning`/`info` unless the issue is clearly broken.

## Adding or changing a harness adapter

1. Check the harness's official documentation for what it loads at launch, what loads on demand, configuration switches and documented limits. Note the doc URLs and the date you checked them.
2. Implement `build<Harness>()` in `src/harnesses/<id>.ts` using `HarnessContext` and `addInstruction()`. Read files only through the loader helpers so stripping, token estimates and line offsets stay consistent. Never fetch remote instructions.
3. Register the ID in `src/harness.ts` (`HARNESS_IDS`, `HARNESS_INFO`), `src/types.ts`, the dispatch in `src/harnesses/index.ts`, the CLI help and `src/cli.ts` validation path. Update auto-detection (`detectHarness`) only with markers that unambiguously belong to that harness.
4. Add `test/harness-<id>.test.ts` covering launch files, precedence, every finding type the adapter can emit (including a false-positive guard), `--user` scope if any, and `trace` behavior if it has nested or conditional files.
5. Update `docs/HARNESSES.md` (support matrix, scope section, auto-detection order, limits, verification date) and the README/site support lists. If the adapter starts measuring a new layer (for example skills), say so honestly in both.
6. Bump the version according to the change; new adapters and new rule groups are minor releases.

If the real harness behaves differently from your adapter, an issue with the harness version, the files involved and the harness's own inspection output is more valuable than a guess. File it before changing behavior.

## Changing how context is counted

Token numbers are estimates (`ceil(chars / 4)`); never describe them to users as exact provider tokens. If you change what is counted, update:

- tests in `test/scanner.test.ts` and the matching `test/harness-*.test.ts` that assert totals;
- the "What ctxscale measures" sections in `README.md` and `docs/HARNESSES.md`;
- the HTML report and landing page copy if user-facing claims change.

Good changes include aligning an adapter with documented harness behavior (link the docs page in your PR), reducing false positives, and adding concrete mismatch reports.

## Ideas that would genuinely help

- More contradiction detectors with strong false-positive tests (for example framework-specific conventions).
- A SARIF output format for GitHub code scanning.
- Edge cases for nested rules, symlinks, Windows paths and CRLF files.
- Adapter coverage for skills/commands listings in non-Claude harnesses where the format is stable and documented, with `docs/HARNESSES.md` updated to match.
- A VS Code task or pre-commit hook recipe that people actually use.
- Clearer reports: fewer words, better grouping, keyboard-accessible HTML.

Open an issue before starting anything large so we can agree on the shape first.

## Pull requests

- Keep each PR focused. One rule, adapter fix or behavior per PR is ideal.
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
