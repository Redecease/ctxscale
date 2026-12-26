# Changelog

All notable changes to ctxscale are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [0.1.0] — 2026-12-25

First public release.

### Added

- `ctxscale` / `ctxscale scan [path]`: measures the always-on launch load for Claude Code — project and ancestor memory, `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` fallback, `.claude/rules/`, `@import` trees (four-hop limit), and the listing cost of skills, legacy commands and agents (1,536-character entry cap).
- `--user` scope for `~/.claude` / `$CLAUDE_CONFIG_DIR` memory, rules, skills, commands and agents.
- `ctxscale trace <file>`: shows the launch load plus path-scoped rules that load when Claude touches a file.
- 24 lint rules across size, imports, memory, rules, secrets, content quality and assets. Contradiction checks cover package managers, quotes, semicolons, indentation, lockfile policy, test runners and `always`/`never` pairs.
- Output formats: pretty terminal, Markdown, GitHub annotations, JSON, and a self-contained HTML report (`--html`).
- `ctxscale.config.json`: budget, context window, `failOn`, `includeUser`, and per-rule severity overrides including `group/*` wildcards.
- `ctxscale init`: writes a config and GitHub Actions workflow.
- Composite GitHub Action (`Redecease/ctxscale@v0.1.0`) and reusable CI workflows.
- `ctxscale rules`: lists every built-in check.
- Claude Code plugin marketplace: `/plugin marketplace add Redecease/ctxscale`, `/plugin install ctxscale@ctxscale`, then `/ctxscale:audit` (zero context cost until invoked).
- Programmatic API exported from the package (`scanProject`, `traceProject`, `analyzeModel`, `lintText`, `matchGlob`, and more).
- Offline interactive landing page and browser demo that reuses the same content rules as the CLI.

### Known limits

- Token counts are estimates (`ceil(chars / 4)`), not Anthropic's tokenizer.
- Claude Code's system prompt, built-in tools, MCP tool schemas, auto memory, plugin/MCP listings and synced claude.ai skills are not measured.
- `skillOverrides` and `claudeMdExcludes` from Claude settings are not applied.
- Managed policy `CLAUDE.md` files are not scanned.
