---
name: audit
description: Audit what Claude Code (or another coding harness) loads at launch, lint CLAUDE.md, AGENTS.md, rules, imports, and skills, then propose concrete fixes.
argument-hint: "[path] [--harness claude|codex|opencode|cursor|gemini|copilot|agents] [file to trace]"
disable-model-invocation: true
---

# ctxscale context audit

Use the `ctxscale` CLI to measure and lint what the active harness loads before the first prompt.

Requires Node.js 20 or newer. `npx` downloads the CLI once; project files never leave the machine.

## Steps

1. Run the scan with Bash from the project root (or the path in `$ARGUMENTS`):

   ```bash
   npx --yes ctxscale@latest scan . --format json
   ```

   - Exit code `0` means pass, `1` means findings reached the fail threshold (stdout still contains the report), and `2` means a usage or runtime error.
   - Pass `--harness <id>` when the user names a harness (`claude`, `codex`, `opencode`, `cursor`, `gemini`, `copilot`, `agents`). Otherwise ctxscale auto-detects from project files. Use the same `--harness` value for every command in this run.
   - If `$ARGUMENTS` includes a file path (for example `src/api/users.ts`), also run:

     ```bash
     npx --yes ctxscale@latest trace <file> --format json
     ```

2. Summarize for the user, in under 150 words:
   - the harness ctxscale measured (`result.harness`);
   - launch load in estimated tokens, percent of budget, and percent of the context window;
   - findings by severity;
   - the two or three largest contributors (files, imports, or asset listings);
   - for a trace, which conditional rules or nested instruction files load when that file is touched.

3. Explain every error and warning in plain language with the exact fix. Useful facts:
   - Imports load in full alongside the file that imports them; they do not save context. Claude expands four hops; Gemini CLI expands five levels.
   - Conditional rules load only when a matching file is touched: Claude `.claude/rules/` with `paths:`, Cursor `.mdc` with `globs`, Copilot `.instructions.md` with `applyTo`, and nested OpenCode, Gemini or Cursor files.
   - Skills, commands and agents cost only a listing entry at launch, and only for the Claude Code adapter; their bodies load when invoked.
   - `harness/*` findings mean a file is shadowed, skipped by a size limit, malformed, manual, or missing — fix the file or the harness config.
   - Conflicting instructions let the model pick either one arbitrarily.
   - Never keep a real credential in an instruction file. Removing it is not enough: rotate it.

4. Ask before editing any file. When the user agrees, make the smallest change that preserves intent: remove duplicates, delete one side of a contradiction, cut vague lines, move path-specific guidance into the active harness's path-scoped rules (for example `.claude/rules/` with `paths:`), delete shadowed copies, or raise/trim a harness limit. Do not rewrite the user's instructions wholesale.

5. Re-run the scan with the same harness and report the before and after launch token counts.
