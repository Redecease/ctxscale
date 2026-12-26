---
name: ctxscale-audit
description: Audit what a coding agent loads before it answers (CLAUDE.md, AGENTS.md, rules, imports, skills), explain the findings, and propose concrete fixes using the ctxscale CLI.
argument-hint: "[path] [--harness claude|codex|opencode|cursor|gemini|copilot|agents] [file to trace]"
---

# ctxscale context audit

Use the `ctxscale` CLI to measure and lint the instruction files the active harness loads at launch.

Requires Node.js 20 or newer. `npx` downloads the CLI once; project files never leave the machine.

## Steps

1. Run the scan from the project root (or the path in `$ARGUMENTS`):

   ```bash
   npx --yes ctxscale@latest scan . --format json
   ```

   - Exit code `0` means pass, `1` means findings reached the fail threshold (stdout still contains the report), and `2` means a usage or runtime error.
   - Pass `--harness <id>` when the user names a harness (claude, codex, opencode, cursor, gemini, copilot, agents). Otherwise ctxscale auto-detects it from project files.
   - If `$ARGUMENTS` includes a file path (for example `src/api/users.ts`), also run:

     ```bash
     npx --yes ctxscale@latest trace <file> --format json
     ```

2. Summarize for the user, in under 150 words:
   - the harness ctxscale measured (`result.harness`);
   - launch load in estimated tokens, percent of budget and percent of the context window;
   - findings by severity;
   - the two or three largest contributors (files, imports or listing entries);
   - for a trace, which path-scoped or directory-scoped rules load when that file is touched.

3. Explain every error and warning in plain language with the exact fix. Useful facts:
   - Imports generally load in full with the importing file; Claude Code expands four hops and Gemini CLI five levels by default.
   - Conditional rules (Claude `.claude/rules` with `paths:`, Cursor `.mdc` with `globs`, Copilot `.instructions.md` with `applyTo`, nested Gemini/OpenCode/Cursor files) load only when a matching file is touched.
   - Skills, commands and agents listing costs are counted for Claude Code only.
   - Conflicting instructions leave the model free to pick either one.
   - Never keep a real credential in an instruction file. Removing it is not enough: tell the user to rotate it.

4. Ask before editing any file. When the user agrees, make the smallest change that preserves intent: remove duplicates, delete one side of a contradiction, replace vague lines with exact commands, scope file-specific guidance, or remove shadowed/uncounted files. Do not rewrite the user's instructions wholesale.

5. Re-run the scan with the same harness and report the before and after launch token counts. Token numbers are estimates (`ceil(chars ÷ 4)`), not the provider's tokenizer.
