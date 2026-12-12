# Obuzabe developer guide

[Product overview](../README.md) · [Service settings](#configuration-and-data) · [API](#server-api) · [Checks](#checks)

## Run locally

Use a current Node.js 24 or 26 release and pnpm 8 for the bundled lockfile. The bundled wall, six annotated routes and local planning work without credentials. The optional motion service and the offline detection report use Python 3.11.

```sh
pnpm install --frozen-lockfile
pnpm precompute
pnpm dev
```

Open [Japanese](http://127.0.0.1:3000/ja) or [English](http://127.0.0.1:3000/en). For a production rehearsal, stop the development server and run `pnpm build && pnpm start`. Both commands listen on the loopback interface. Use one server process with a writable data directory. The local demo has one climber and no login. Keep it off public networks and shared proxies.

## Sample wall and route suggestions

After scanning the sample, select a route directly on the wall or preview it with a route card. The full wall stays in view during selection, body setup, playback and height comparison. Zoom and pan are available when reviewing uploaded photos or editing annotations.

Blush, Jade, Gold and Ruby are ungraded practice lines inferred from detected hold colours and positions. Some use nearby footholds of another colour.

Dotted lines show additional suggestions. Select one to isolate it, or use the eye button to hide suggestions. Dashed rings mark possible alternatives at the same height. Thicker rings highlight estimated handholds. Select a suggestion to see **START?** and **TOP?**. Only registered routes enter the move planner.

The regular scan estimates one or two holds at each end locally, including for uploads. It looks for starts at 15–39% of wall height and finishes in the upper 35%, skipping known footholds and thin detections across the top boundary. With no wall calibration, it uses the image height and bottom edge. Cropping can affect these estimates. An end without a plausible handhold stays unknown. These estimates do not confirm the route, its grade or whether it can be climbed. Cloud marking scans remain opt-in.

The browser checks grey and blue detections against the photo to recover white holds under cool lighting. It merges overlapping detections and groups nearby holds of the same colour into ascending paths. A path needs at least five holds spanning 40% of the visible wall or image. Some footholds can be shared with registered routes. At least four holds in a suggestion must be unassigned, including at least three along the path. Coverage below 65% is marked partial.

## Sponsor demo

[Rehearsal steps and measured results (中文)](演示验收.md)

Keep secrets in an untracked `.env.local`. Set `NEBIUS_API_KEY`, `NEBIUS_MODEL` and the Neo4j settings below. Use a dedicated climber ID. Install both Python packages in the same environment for acceptance.

```sh
pnpm install --frozen-lockfile
python3.11 -m venv .venv
.venv/bin/python -m pip install -r services/motion/requirements.txt -r vision/requirements.txt
pnpm precompute
pnpm acceptance
pnpm demo:check:full
pnpm demo:motion
```

`pnpm demo:motion` starts Next.js and Python with required Nebius decisions. `pnpm demo` omits the bundled motion process. For a production server use `pnpm build && pnpm start:demo` and configure the motion URL separately. The strict setting overrides any saved local coaching choice. An unavailable model, invalid response or timeout stops the read with a visible error. The graph and motion layers report their own fallbacks. Select Neo4j in the demo panel and check the source badges before presenting. [Saved Cypher](neo4j/README.md) covers the final graph walkthrough.

Use a seeded demo database for `pnpm demo:check:full`. It starts its own Python service on loopback port 18046, checks Aura in the same process, then runs the actual streaming read handler with a temporary climber. The check rolls back graph transactions and fails on any fallback. It prints setup and recommendation times separately. The command allows two database preflight queries plus one read with at most 48 Cypher statements, two local solver requests and three potentially billable model decisions. On stage, run the connection check in the **same running demo panel** before reading. The standalone check cannot warm another process's connection pool.

`pnpm demo:check` calls the configured model up to three times using a synthetic Coral request with temporary local memory and a warm TypeScript graph. It disables motion and Neo4j to isolate inference. `pnpm pick-model` sends one potentially billable probe per explicitly listed model (up to three comma-separated IDs in `NEBIUS_MODEL_CANDIDATES`, otherwise `NEBIUS_MODEL`). It reports the fastest successful sample and never edits configuration.

## Run the Python motion solver

After installing the Node dependencies, run these commands from the repository root. Stop any other development server for this checkout first.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r services/motion/requirements.txt
pnpm dev:motion
```

This starts FastAPI on loopback port 8042 and Next.js on port 3000 with a fresh shared token. Ctrl+C stops both. The launcher checks `MOTION_PYTHON`, then `.venv/bin/python`, then `python3.11`. Open [Ruby at 162 cm](http://127.0.0.1:3000/en/route/ruby?h=162&ape=1&mob=normal&g=stable&mode=skip). **Motion Python** identifies a refined result. The four percentages indicate estimated vertical support just before releasing the highlighted limb.

To run separately, use `pnpm motion` in one terminal and set `MOTION_SERVICE_URL=http://127.0.0.1:8042` in Next's `.env.local` before starting `pnpm dev` or `pnpm start`. Export the same `MOTION_SERVICE_TOKEN` to both processes if enabling authentication. A remote service requires HTTPS and a token. Leave the URL blank to keep the original planner alone. The service exposes `GET /health` and `POST /v1/solve`. Its [versioned request](../services/motion/contracts.py) contains body dimensions, flexibility, contact coordinates and motion keyframes. It receives no photographs, route or climber IDs, training history or database credentials.

## How a sequence is recommended

The planner first finds the lowest achievable difficulty band for the hardest move from the mat to TOP. Within that band it compares cumulative physical demands, effort and preferences. An extra foot placement can win even with **Fewer moves** selected. Both engines use the same [stability model](../lib/planner/stability.ts). The reader shows the crux and its main contributing factor for each candidate. These are relative estimates from a vertical-wall model. The demo has no calibrated probability of sending a problem.

With motion enabled, Next sends up to three candidate sequences together after the Neo4j transaction finishes. The TypeScript search fallback uses the same interface. Python keeps the hold order and first-touch poses fixed. It evaluates nearby 3D hip positions, joint ranges and support shares, then minimizes changes in posture and loading across the whole sequence. It checks supporting limbs along each segment at 50 ms intervals and additional spatial samples. Consecutive foot placements can include a weight transfer without adding a numbered step.

Motion costs only affect ranking within the selected stability band. A second search can penalize heavily loaded bent arms on the exact transitions from the previous recommendation. Explicitly infeasible candidates are excluded. On a timeout, invalid response or service outage the reader reports a fallback and uses graph results. The [model](../services/motion/balance.py) approximates vertical support and lateral balance on a vertical wall. It does not measure forces, simulate dynamic jumps or predict success rates.

## Rehearse the memory flow

Playback begins on the mat with both hands on START. The planner evaluates floor positions, the first two foot placements and any further foot changes before the first hand move. These actions contribute to route cost and appear under **Prep**. Move 1 and the practice loop keep their on-wall numbering. The lowest hold is optional. A start that requires jumping to the grips falls outside this model.

1. Open [the demo controls](http://127.0.0.1:3000/en/admin/demo) and verify the model and graph status. The preset **replaces the current climber's history** with two Coral attempts. Use a fresh `DEMO_CLIMBER_ID` to protect existing records.
2. Open [Coral at 162 cm](http://127.0.0.1:3000/en/route/coral?h=162&ape=1&mob=normal&g=stable&mode=skip). Use the revisit link to find the recorded right-hand move to C08. Record “can’t reach” on that move. Model decisions can change the order of candidates. Only repeat the record if the hold and signature match.
3. Open [Slate](http://127.0.0.1:3000/en/route/slate?h=162&ape=1&mob=normal&g=stable). Once the recommended sequence is ready, the reader shows the matching move numbers and the earlier Coral attempt. Choose Avoid. Open Slate again and choose Practice to highlight and loop the matching moves.
4. Compare 162 and 180 cm on Coral. The first split is early. At the later shared stance the shorter climber takes C10 while the taller climber reaches C11 directly. The comparison uses neutral costs. `pnpm rehearse` checks these examples locally without changing the demo history.

The memory prompt checks numbered moves on the selected recommendation only. Avoid and Practice save the choice and request a new plan. Required mode uses Nebius before presenting a recommendation, including when a memory prompt follows.

Use **Undo** beside the last saved hold to remove that attempt. For earlier attempts, open **History** from the home or reader header (the clock icon on narrow reader screens). The **View or remove past records** link in the stuck dialog opens the same list. Confirm the individual record in the history list. The next read uses the remaining attempts and sends to calculate personal factors. Removing the last attempt for a move signature also clears its Avoid or Practice preference.

The planner checks both knees together when each foot is outside its corresponding hip. It can change the hip position or move order to keep the knees apart during the weight transfer. The animation keeps a weight shift within its move. These checks are heuristics for the illustrated front-facing body model.

## Configuration and data

Copy the relevant entries from [.env.example](../.env.example) into an untracked `.env.local` and restart the server. Only the server needs credentials. The default is to try configured services and fall back locally. The demo panel persists engine and policy overrides across restarts.

- `PLANNER_ENGINE=ts` and `AGENT_MODE=local` select local planning and coaching. Leave all service credentials and `VISION_SERVICE_URL` empty for fully offline use.
- `DEMO_CLIMBER_ID` defaults to `me`. In local development, records, preferences, pending changes and panel settings live in `data/local-memory.json` or `data/local-memory-<id>.json`. Use `OBUZABE_DATA_DIR` for another writable directory. Each update uses a temporary file and rename. A per-climber queue serializes writes in one process.
- Neo4j requires `NEO4J_URI`, `NEO4J_USERNAME` (or the original `NEO4J_USER`) and `NEO4J_PASSWORD`. Set `NEO4J_DATABASE` to select a database explicitly. Use a dedicated database with APOC Dijkstra. The app needs read/write access to its graphs and permission to call the procedure. Only seeding requires schema permissions. Memory sync uses the configured database independently of the path engine. Pending updates, including resets and presets, are replayed when the same climber reconnects.
- Set `NEBIUS_API_KEY` and a `NEBIUS_MODEL` that supports [function calling](https://docs.tokenfactory.nebius.com/ai-models-inference/function-calling). Nebius sets bounded weights, decides whether to replan once if concerns arise, then chooses an eligible candidate and writes Japanese and English cues. Only goal, preference mode, hold counts, weights, anonymous candidate summaries, hints and template cues for key steps are sent. Body measurements, photos and training records stay out of these calls.
- In regular mode the demo panel allows local coaching. A failed model call ends paid work for that request and uses local coaching. Set `DEMO_REQUIRE_LLM=true` for mandatory model decisions. The model workflow defaults to 25 seconds with a hard cap of 28 seconds (`AGENT_TIMEOUT_MS`).
- Photos are matched against the SHA-256 of `public/wall/wall.jpg`. The sample returns the corrected wall in `data/truth/wall.json`. In local development, an unmatched upload stays on your machine by default. Hosted deployments use the private Python service described [below](#hosting-on-vercel). Setting `VISION_SERVICE_URL` permits forwarding the original bytes once to that trusted endpoint as multipart field `file`. It must return a response matching [WallPreviewSchema](../lib/types.ts) with the same hash. New walls still require route registration and annotation. The [Python vision pipeline](../vision/README.md) provides a CLI, FastAPI server and evaluation tests. The sponsor demo disables browser pixel inference and the marking scan endpoint.
- `pnpm precompute` warms the 162 and 180 cm profiles. Other heights and arm spans are computed on demand. The cache defaults to `data/cache/graphs` and can be relocated with `OBUZABE_CACHE_DIR`. Route changes invalidate it by content. Bump the graph version in [profiles.ts](../lib/server/profiles.ts) after changing graph generation rules.

### Experimental marking scan in regular development mode

In `.env.local`, set `NEBIUS_API_KEY` and choose a Nebius model that accepts images for `NEBIUS_VISION_MODEL`, such as [google/gemma-3-27b-it](https://nebius.com/models/google/gemma-3-27b-it). Restart the app. For manual scanning only, keep `VISION_SERVICE_URL` blank.

Upload a JPEG, PNG or WebP up to 8 MiB. The browser builds suggestions from the returned hold positions or, if unavailable, from contrasting colour patches in the preview. This local fallback works best with a well-framed wall, distinct hold colours and even lighting. It can miss neutral holds and combine nearby lines. It does not require a model key.

For an unregistered wall, review the photo and choose **Send to Nebius and scan** to read markings. Only this action sends the displayed JPEG to Nebius. The browser removes the original metadata and limits the longest edge to 1600 pixels. Each scan makes at most one paid call with no automatic retry. The sample uses its local annotations.

Select a numbered marking to zoom in on the estimated tape, grade, start or finish. Check each reading against the photo. These temporary markings do not create routes or feed the move planner. Leave `NEBIUS_VISION_MODEL` blank to disable scanning independently of coaching.

### Connect AuraDB Free

1. Create a dedicated Free instance in the [Aura console](https://console.neo4j.io/). Save its credential download privately. Use the database password with the encrypted `neo4j+s://` URI. The server never needs your console login password.
2. On a fresh checkout, copy the downloaded dotenv file to `.env.local` at the project root. If you already have local settings, merge only the Neo4j entries. Keep the file private and untracked.
3. When the instance is running, run `pnpm neo4j:check`. The preflight checks for existing data and permission to run [APOC Dijkstra](https://neo4j.com/docs/aura/apoc/). A successful connection and `dijkstra: true` are expected. Review any existing data before seeding.
4. On a new dedicated instance run `pnpm seed`. For a previously seeded instance missing signature links, `pnpm neo4j:similarity` initializes only those links. Run `pnpm parity` and select Neo4j on the demo panel.

## Hosting on Vercel

### Public sample wall

The [public site](https://obuzabe-public.vercel.app/en) runs the TypeScript planner in a Web Worker. It uses cached geometry for six routes. It has no upload service, account storage, API handlers, model access or admin pages. Height, reach and route choices appear in shareable URLs.

Run `pnpm build:public` after installing dependencies. The [export script](../scripts/build-public.mjs) builds an isolated app from an explicit list of inputs and prints a fresh `out/public-…` directory. The build needs Google Fonts. The public flag selects the UI and local transport. The isolation comes from shipping only static output.

To update production, use only that new directory as the deployment root for the separate `obuzabe-public` project with framework preset **Other**. Keep it disconnected from Git and private services. Never deploy the repository root to this project. Verify both languages, playback and comparison without signing in. Confirm that admin, history and API URLs return 404.

### Private full app

The [Services configuration](../vercel.json) routes browser requests to Next.js. A private FastAPI service handles motion and vision over the `PYTHON_API_URL` binding. Vercel supplies this URL. Keep the Python service private and set a randomly generated `MOTION_SERVICE_TOKEN` as a server-side Secret for both services.

Before deploying, enable Vercel Authentication for **All Deployments**, including the production domain. Everyone granted access shares one demo climber and can change settings, reset that climber and use paid model calls. The API origin checks supplement this sign-in requirement. Per-process quotas apply separately to each running instance.

Set the Neo4j connection and Nebius variables described above in the production environment only. Use a separate database and credentials if enabling previews. Hosted sessions store history and settings in Neo4j under `hosted-demo` by default. Override that ID with `DEMO_CLIMBER_ID` to isolate another deployment. A database outage returns an error to avoid losing changes. Only disposable graph caches use temporary disk.

The hosted photo form converts images over 4 MiB and up to 8 MiB to a JPEG with a maximum edge of 1600 pixels before sending them to the API. Smaller files retain their bytes for hash matching. Keep private documents, local history and environment files out of the deployment.

## Server API

Browser API calls must be same-origin. Local servers accept loopback hosts. On Vercel the server accepts its exact deployment and branch hosts, plus its production host in production. Send JSON except for photo files. [Request schemas](../lib/contracts.ts) and [event types](../lib/types.ts) define the wire format.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/vision` | Accept `{"sample":true}`, multipart field `file` or a JPEG, PNG or WebP body up to 8 MiB |
| `POST /api/vision/markers` | Send the preview JPEG up to 4 MiB with the matching `X-Vision-Provider` header. Returns up to 32 markings with coordinates relative to the top left, scaled from 0 to 1 |
| `POST /api/agent` | Stream plans, tools, candidates and notes via SSE. Finish with `done` or `error` |
| `POST /api/compare` | Compare `routeId`, `h1`, `h2` and optional `ape` |
| `GET /api/memory` | Return grouped attempts, storage and sync status |
| `POST /api/stuck` | Record a failed move and reason. Returns the attempt ID and updated count |
| `POST /api/preference` | Store the avoid or practice preference for a remembered signature |
| `POST /api/sent` | Record a send and update confidence and grip factors |
| `POST /api/admin` | Check health, read a snapshot, change settings, reset or preset the current climber, or remove one attempt with `{"action":"undoStuck","id":"<attempt ID>"}` |

```sh
curl -N -H 'Content-Type: application/json' \
  -d '{"routeId":"coral","heightCm":162,"goals":["stable"]}' \
  http://127.0.0.1:3000/api/agent
```

Request limits are per process in a rolling minute. The demo allows 120 API calls including up to 24 planning calls. Each operation has at most 48 Cypher queries, 3 Nebius decision requests and 1 vision upload. Minute limits are 240 Cypher queries, 30 Nebius requests and 10 vision uploads. A manual scan counts against both the vision and Nebius limits. Lower them in [limits.ts](../lib/server/limits.ts) for smaller provider quotas. Automatic SDK retries are disabled. HTTP 429 responses pause Nebius requests according to Retry-After. A warning is logged on crossing 80% of a minute allowance. The caller receives a stop or fallback reason on failure and the external request count via `X-External-Requests`, the SSE terminal event or the CLI summary.

The motion client makes at most two batches per read or height comparison and 48 per minute per process. Each batch has a four-second deadline, no retries and a 128 KiB request limit. A 429 pauses new requests according to `Retry-After`. The solver handles one batch at a time and returns 503 when busy.

## Checks

The [CI workflow](../.github/workflows/ci.yml) runs on pull requests targeting `main`, pushes to `main`, merge queue updates and manual dispatch. It uses Node.js 26, pnpm 8.14.0 and the Python version in [`.python-version`](../.python-version). The runner installs all three requirements files, generates Next.js route types, checks TypeScript and route data, tests the private FastAPI service, precomputes the sample graphs, runs `pnpm acceptance` and builds Next.js. The build needs access to Google Fonts. Tests use local data and loopback HTTP without Neo4j, Nebius or deployment secrets.

After the first run, select **Obuzabe CI** as a required status check in the GitHub rules for `main` to block failing merges. Vercel handles deployments separately. To hold production releases until the push check passes, require **Obuzabe CI** in Vercel Deployment Checks as well.

| Command | Coverage |
| --- | --- |
| `pnpm test`, `pnpm typecheck`, `pnpm lint:i18n` | Isolated offline tests, strict TypeScript, Japanese and English keys |
| `pnpm test:motion` | Python tests and an isolated HTTP run on loopback port 18045 for all six routes at 162 and 180 cm. No cloud services required |
| `pnpm validate-route [path]` | Validate the bundled annotations or a route JSON file |
| `pnpm gen coral 162`, `pnpm plan slate 162 --avoid 'LF\|up-left\|<0.7\|jug'` | Inspect a graph or print neutral TypeScript candidates. Also accepts `--practice` |
| `pnpm eval:vision` | Compare saved automatic detections to the checked wall using one-to-one IoU matches |
| `pnpm acceptance` | Run local checks with strict design thresholds, including posture, swing and vision. Returns nonzero when a target is missed |
| `pnpm neo4j:check` | Read-only Neo4j check with at most two queries, no model calls or memory sync |
| `pnpm smoke` | Probe configured services and the local photo cache. Includes one potentially billable tool call with synthetic input when an agent model is configured |
| `pnpm seed [route]` | Create indexes, seed coaching and route data, and write 162 and 180 cm profiles for Coral and Slate by default. Pass one route ID such as `jade` to target its profiles within the query budget |
| `pnpm parity [route]` | Run both engines on the same choice of profiles, checking entry poses, foot placements, hand sequences and costs within 1e-6. Rolls back temporary profiles and graph costs |

`pnpm acceptance` runs Vitest, message parity, the A–F rehearsal, both Python suites, the vision report and the motion integration test on 127.0.0.1:18045. `pnpm acceptance --services` also runs Neo4j parity and the potentially billable Nebius rehearsal separately. Use `pnpm demo:check:full` for the combined latency check.

## Known demo limits

New calibrations require 2–30 px/cm. The registered low-resolution sample retains its original 1.213 px/cm scale. Solid load arrows represent recorded directions and dashed arrows represent the default. The automatic report refines frozen detector proposals and the sample photo. It matches 163 of 168 holds and covers all 70 route holds including C04. It does not measure performance on an unseen wall.

At arm span ratio 1, Slate has no complete path at 155 cm or at 162, 170 and 180 cm with stiff mobility. Ruby also has no complete path at 155 and 162 cm with stiff mobility. The median extension gate applies to primary paths. Individual alternatives may have lower medians. A valid discrete swivel angle can still switch abruptly between frames. All results are estimates for a vertical wall.
