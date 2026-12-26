# Architecture

The storefront is a Next.js app backed by Postgres.

- API handlers live in `src/api/handlers/`.
- Validate every request body with zod before it reaches a handler.
- Background jobs live in `src/jobs/` and run through the queue in `src/queue/`.
- Never edit generated files in `src/generated/` by hand; run `pnpm generate`.
