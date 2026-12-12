<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Obuzabe project invariants

1. Use centimetres with a bottom-left origin and positive y upwards. Convert pixels at the vision, annotation and drawing boundaries only.
2. Body and planner code own contacts and poses. The motion service may refine the trajectory with fixed contacts. Nebius can adjust bounded weights, request one replan, select a validated candidate and write bilingual notes.
3. Use the same stability bands and support costs for both engines. Install the shared costs in Neo4j by move ID.
4. Keep lib/body and lib/planner deterministic and free of network, filesystem, wall clock and unseeded randomness.
5. Share the candidate algorithm in section 8.1 across both engines. Check hand sequences and costs with parity.
6. Bound external calls by time and quota. Protect credentials, count failures, respect Retry-After and surface fallback or error events. Required Nebius mode must fail visibly if a model decision fails.
7. Keep UI text in messages/ja.json and messages/en.json with identical keys. Identify the actual source of each decision.
8. Never edit data/truth or the original detector proposals to improve metrics. Tune the vision pipeline and regenerate the derived output.
9. Never tune costs for specific routes or heights to pass section 14. Report any missed conditions.
10. Keep photo inference in vision/ for the sponsor demo. Use the SHA-256 cache or VISION_SERVICE_URL. Do not infer route markings in the browser or send photos to Nebius in this mode.
11. Resolve elbows and knees with lib/body/limb.ts using the planner's rigid roots. Never substitute a 2D bend, rotate the torso or average joint positions. Flag infeasible frames during development.
12. Keep joint limits in lib/body/rom.ts and test the Python implementation against the same constraints. Limits must relax monotonically across mobility 0.8, 1.0 and 1.2. Never relax them to force a route to work.
