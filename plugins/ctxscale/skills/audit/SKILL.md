---
name: audit
description: Audit Claude Code's always-on context, lint CLAUDE.md, rules, imports, and skills, then propose concrete fixes.
argument-hint: "[path or file to trace]"
disable-model-invocation: true
---

# ctxscale context audit

Use the `ctxscale` CLI to measure and lint what Claude Code loads before the first prompt.

Requires Node.js 20 or newer. `npx` downloads the CLI once; project files never leave the machine.

## Steps

1. Run the scan with Bash from the project root (or the path in `$ARGUMENTS`):

   ```bash
   npx --yes ctxscale@latest scan . --format json
   ```

   - Exit code `0` means pass, `1` means findings reached the fail threshold (stdout still contains the report), and `2` means a usage or runtime error.
   - If `$ARGUMENTS` looks like a file path (for example `src/api/users.ts`), also run:

     ```bash
     npx --yes ctxscale@latest trace <file> --format json
     ```

2. Summarize for the user, in under 150 words:
   - launch load in estimated tokens, percent of budget, and percent of the context window;
   - findings by severity;
   - the two or three largest contributors (files, imports, or asset listings);
   - for a trace, which path-scoped rules load when that file is touched.

3. Explain every error and warning in plain language with the exact fix. Useful facts:
   - Imports load in full alongside the file that imports them; they do not save context.
   - Rules in `.claude/rules/` with `paths:` frontmatter load only when a matching file is touched.
   - Skills, commands, and agents cost only a listing entry at launch; their bodies load when invoked.
   - `disable-model-invocation: true` removes a skill from Claude's listing entirely.
   - Conflicting instructions let Claude pick either one arbitrarily.
   - Never keep a real credential in an instruction file. Removing it is not enough: rotate it.

4. Ask before editing any file. When the user agrees, make the smallest change that preserves intent: remove duplicates, delete one side of a contradiction, cut vague lines, move path-specific rules into `.claude/rules/` with `paths:`, or import an existing `AGENTS.md` instead of duplicating it. Do not rewrite the user's instructions wholesale.

5. Re-run the scan and report the before and after launch token counts.
