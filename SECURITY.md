# Security policy

## Supported versions

Security fixes are provided for the latest published release of `ctxscale`.

## What ctxscale does with your files

- It reads local files in the scan directory, ancestor `CLAUDE.md` files, and — only with `--user` — your Claude config directory (`~/.claude` or `$CLAUDE_CONFIG_DIR`).
- It does **not** make network requests, run your project's code, send telemetry, or upload file contents.
- The HTML report is self-contained and embeds paths, finding messages, and token estimates. Review it before sharing publicly: paths and quoted instruction fragments can be sensitive.
- When a suspected credential is found, ctxscale reports its type and location but never prints the matched secret value.

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting on [Redecease/ctxscale](https://github.com/Redecease/ctxscale/security/advisories/new). Do not open a public issue for security problems.

Include the affected version, a minimal reproduction, and the impact you believe it has. You can expect an acknowledgement within a few days.

## Scope

In scope: denial of service through crafted instruction files (catastrophic regex backtracking, symlink loops), path traversal in `@import` resolution or `init`, unintended secret disclosure in output, and unsafe HTML injection in reports.

Out of scope: issues that require an attacker to already control your local files or terminal, and the accuracy limits that are documented in the README (token counts are estimates).
