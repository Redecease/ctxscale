# Architecture

ctxscale answers one question first: **what reaches Claude Code's context before the user types anything, and what is wrong with it?** Everything else — lint findings, budgets, traces, reports — is built on that accounting.

## Design constraints

- **Zero runtime dependencies.** The published package ships only compiled JavaScript. Install and startup stay tiny, and there is no supply chain beyond Node itself.
- **Local only.** No network requests, telemetry, or code execution from the scanned project. `@import` files are read as text.
- **Honest numbers.** Anthropic does not publish a local tokenizer for Claude, so every token figure is `ceil(chars / 4)` and labeled "est. tokens". The HTML report, terminal output, README and landing page all say so.
- **Pure core.** `src/core/` imports nothing from `node:*`. The browser demo imports the same rules and analyzers through esbuild, so a rule only has to be written once.

## Data flow

```text
argv ──► cli.ts ──► config.ts (flags > ctxscale.config.json > defaults)
                        │
                        ▼
              scanner.ts: buildScanModel()
                ├─ user scope (optional): ~/.claude/CLAUDE.md, rules/, skills/, commands/, agents/
                ├─ memory chain top-down: CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md
                │    └─ AGENTS.md fallback when no CLAUDE file exists in the chain
                ├─ project rules: .claude/rules/**/*.md (always-on or paths-scoped)
                ├─ imports: recursive @path resolution, 4-hop limit, cycles, duplicates
                └─ assets: skills/<name>/SKILL.md, commands/**/*.md, agents/**/*.md
                        │
                        ▼  ScanModel { docs, rootFiles, assets, structuralFindings, notes }
              core/analyze.ts: analyzeModel()
                ├─ size rules + budget check
                ├─ core/rules.ts: lintContent() + lintAssets()
                ├─ severity overrides + sorting + counts
                └─ totals + pass/fail
                        │
                        ▼  ScanResult (serializable; no raw file contents)
          report.ts / report-html.ts ──► pretty, markdown, github, json, html
```

`traceProject()` reuses the same model and adds matching path-scoped rules for one target file. `initProject()` writes a config and workflow and never scans.

## The context model

The behavior mirrors Claude Code's documented memory, rules and skills loading (see the official [memory docs](https://code.claude.com/docs/en/memory) and [skills docs](https://code.claude.com/docs/en/skills)). The details that matter:

### Memory files

- Project chain: every directory from the top-most ancestor down to the working directory, excluding the filesystem root. Each directory contributes `CLAUDE.md`, `.claude/CLAUDE.md`, then `CLAUDE.local.md`, if present.
- Scope labels: `project` for `CLAUDE.md` and `.claude/CLAUDE.md`, `local` for `CLAUDE.local.md`, `user` for `~/.claude/CLAUDE.md` or `$CLAUDE_CONFIG_DIR/CLAUDE.md`.
- `~/.claude/CLAUDE.md` is never treated as an ancestor project file, even when scanning a project below the home directory. Otherwise `--user` would count it twice.
- If no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` exists anywhere in the chain, every `AGENTS.md` and `.claude/AGENTS.md` in the chain loads instead. Explicit project-instruction settings (`claude-md-and-agents-md`, `managed-only`, etc.) are not read.
- If a CLAUDE file exists and a root `AGENTS.md` (or `.claude/AGENTS.md`) is present but not imported, `memory/agents-md-ignored` warns. An `@AGENTS.md` import counts as loaded.

### Rules

- `.claude/rules/**/*.md` (recursively, symlinked directories followed once).
- YAML frontmatter is parsed with a small, purpose-built parser in `src/core/frontmatter.ts` that handles the fields ctxscale needs: `paths` (block list, inline list, or comma-separated string), plus `description`, `name`, `when_to_use` and `disable-model-invocation` for assets.
- A rule with a non-empty valid `paths` list is **conditional**: excluded from launch totals, included in `trace` when a pattern matches the target file. Invalid YAML in `paths` makes Claude load the rule always-on, so ctxscale does the same and emits `rules/invalid-frontmatter`.
- An invalid glob pattern matches no files, while the rule's other patterns keep working. ctxscale validates each pattern and emits `rules/invalid-path-pattern`.
- Frontmatter is removed from a rule's loaded text and token count. HTML comments are removed from all loaded text.

### Imports

- Parsed outside Markdown code spans and fenced blocks, so examples in backticks are not imports.
- `@path` resolves relative to the importing file; `~` resolves to the home directory; escaped spaces (`@Design\ Docs/file.md`) are supported; quoted paths (`@"..."`) are ignored. On Windows, imports that still contain backslash separators after escaped spaces are flagged and not loaded, matching the documentation's forward-slash requirement.
- Missing unresolved tokens that look like scoped packages (`@anthropic-ai/sdk`, `@scope/pkg`) are ignored. A token that resolves to a real file is always loaded. A missing token is reported only when it looks like a file path (path prefix, extension, backslash) to avoid false errors in prose.
- Maximum depth is four hops. Deeper imports emit `import/depth-exceeded` and are not read.
- A file already on the current stack is a cycle; a file already loaded elsewhere in the same import tree is a duplicate and counted once. Each root file gets its own tree.
- Imports resolving outside the project produce `import/external` only for project-scoped files. User-scope imports do not need approval.
- Top-level imports over 1,000 estimated tokens emit `import/expensive`.

### Assets

- Skills: `.claude/skills/<name>/SKILL.md` (one level; `.trash` and `synced` skipped).
- Commands: `.claude/commands/**/*.md` (legacy commands, recursively).
- Agents: `.claude/agents/**/*.md` (recursively).
- Only visible assets count toward the always-on listing: `disable-model-invocation: true` hides an asset from Claude entirely. Listing characters are `name + description + when_to_use`, capped at 1,536 per entry. Listing tokens = `ceil(capped chars / 4)`.
- Bodies are counted as on-demand tokens but never added to launch totals.

### Token and size accounting

- `estimateTokens(text) = text.trim() === '' ? 0 : Math.ceil(text.length / 4)` (UTF-16 code units).
- File metrics: `ownTokens/ownChars/ownLines` for the file alone after stripping comments and (for rules) frontmatter; `tokens/chars` inclusive of resolved imports. `strippedChars = max(0, rawChars - ownChars)`.
- Launch totals = sum of launch files' inclusive tokens + visible listing tokens.
- A rule or memory file under a `.claude/rules` or skill path that is only conditionally loaded is excluded from launch totals even though it is listed in `files`.

## Content rules

`src/core/rules.ts` holds the catalog, line-oriented helpers and the content analyzers. Each document is turned into `DocLine[]` with fence detection and inline-code masking. Findings always carry the original file path and 1-based line number (frontmatter offsets are added back through `LintDoc.lineOffset`).

- **Secrets** use high-confidence token patterns plus a placeholder-aware assignment heuristic. The matched value is never included in a finding.
- **Duplicates** normalize bullets, emphasis, whitespace and trailing punctuation; lines under 30 characters, headings, tables and code fences are ignored. Each normalized line is reported once.
- **Contradictions** split non-code lines into clauses, strip double negations such as "don't forget to", and extract typed directives for package manager, quotes, semicolons, indentation, lockfile policy, test runner, and `always X` / `never X` pairs. Positive/positive with different values and positive/negative for the same value conflict. Pairs are deduplicated and capped at 20 findings.
- **Vague** patterns target phrases that cannot be verified; lines that already name a backticked command are skipped for command-like patterns.

These heuristics intentionally prefer precision over recall. If a rule is noisy in your repository, downgrade it in config and open an issue with the false positive.

## Findings pipeline

1. Structural findings are emitted while scanning (missing imports, invalid frontmatter, AGENTS.md ignored, local file not ignored, asset metadata).
2. `analyzeModel()` adds size and budget findings, then `lintContent()` and `lintAssets()`.
3. Rule overrides resolve per finding: exact ID, then `group/*`, then the emitted or catalog default. `off` removes the finding.
4. Findings are deduplicated by `(ruleId, file, line, message)` and sorted: severity (error, warning, info), file, line, rule ID, original order.
5. Counts and `status` are computed after overrides, so a downgraded rule cannot fail CI.

## Reports and API surface

- `renderPretty` writes a fixed-width 74-column terminal report. Color is opt-in through `--color` or TTY detection and is disabled by `NO_COLOR`.
- `renderMarkdown` and `renderGithub` are pure formatters over `ScanResult`.
- `renderHtmlReport` is a pure template with escaped values and no external requests.
- `ScanResult` deliberately contains only metrics, asset metadata, findings and paths. Raw file text never enters JSON output.
- `src/index.ts` re-exports the programmatic API; `runCli(argv, io)` is synchronous and testable without spawning a process.

## Site and browser demo

`site/index.html` is static. `scripts/build-demo.mjs` bundles `src/core` content linting and token estimation into `site/demo.js`; the browser scans pasted text locally and renders the same findings with a different presentation. No file content leaves the page.

## Known gaps

- System prompt, built-in tools, MCP tool schemas, auto memory (`MEMORY.md`), plugin-provided skills/commands/agents, claude.ai synced skills, managed policy files and `skillOverrides` are not counted.
- Import resolution mirrors documented behavior, not every undocumented edge of Claude Code. When in doubt, compare with `/context all` and `/doctor` in Claude Code and file an issue with both outputs.
- Token counts are estimates and should be treated as relative measurements, not billing numbers.
