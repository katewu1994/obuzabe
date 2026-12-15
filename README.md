<h1 align="center">
  <img src="public/obuzabe.svg" width="272" alt="Obuzabe · オブザベ">
</h1>

<p align="center"><strong>Find a way up the wall that fits your reach.</strong></p>

<p align="center">
  <a href="https://obuzabe-public.vercel.app/en">Public demo</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#try-coral">Try Coral</a> ·
  <a href="docs/development.md">Developer guide</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

Obuzabe is a web app for learning to read bouldering routes. Pick a route, enter your height, and watch where each hand and foot goes. Compare two climbers side by side to see when a longer reach changes the next move.

![Coral comparison paused at a shared stance. The 162 cm climber reaches for C10 and the 180 cm climber reaches for C11.](docs/images/coral-comparison.png)

## Quick start

The sample wall includes **six routes** and works without API keys, a database, or Python. Use Node.js 24 or 26 and pnpm 8. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [English](http://127.0.0.1:3000/en) or [日本語](http://127.0.0.1:3000/ja). The first route can take a few seconds to plan. To prepare the 162 cm and 180 cm examples in advance, run `pnpm precompute`.

## Try Coral

1. Choose **Try the sample wall**, select **Coral**, and keep the default height of **162 cm**.
2. Select **Read this route**. Pause on move 6 to see the right hand move from C08 to C10. Use the arrow keys to step through the sequence or the space bar to pause and resume.
3. Open **Compare heights** and select **Compare mid-route**. Both climbers start this section on the same four holds. At 162 cm, the planner suggests using C10 first. At 180 cm, it suggests reaching directly for C11 with the left hand.

[Open the comparison locally](http://127.0.0.1:3000/en/route/coral/compare?h1=162&h2=180&ape=1)

![The route reader shows the right hand reaching C10, three candidate sequences, and a footwork cue for move 6.](docs/images/route-reader.png)

## Plan your next attempt

- **Adjust your reach.** Set your height, arm span relative to height, and mobility. Choose goals such as shorter reaches or fewer moves.
- **Explore alternatives.** Switch between suggested sequences and check which move the planner expects to be hardest.
- **Remember a difficult move.** Select **I’m stuck here** and record why. When a similar move comes up, choose **Avoid** to look for another sequence or **Practice** to loop it.

The planner estimates movement on a vertical wall. It can miss a valid sequence and cannot predict whether you will complete a climb.

## Photos and data

You can review holds and possible routes on an uploaded JPEG, PNG, or WebP image up to 8 MiB. **Move playback requires a registered route.** Uploading a photo alone does not create one.

For local detection, outlines and suggested hold types, follow the [vision setup](vision/README.md) and run `pnpm dev:vision`. With CRUX installed, auto runs three detections per photo. Without CRUX it uses the bundled compact profile. The [ablation study](vision/reports/ablation/README.md) compares accuracy, latency and peak memory on 50 segmentation and 15 separate classification test photos.

The default local setup keeps photos on your machine and saves attempts for one climber. A configured vision service can receive uploads. The optional Nebius marking scan sends a preview when you select it. See [configuration and data](docs/development.md#configuration-and-data) before connecting services or sharing a deployment.

## Development

Next.js serves the Japanese and English interfaces. The TypeScript planner generates movement sequences locally. Optional services add graph search and memory sync with Neo4j, motion refinement with Python, and bilingual coaching with Nebius Token Factory.

| Task | Guide |
| --- | --- |
| Run tests and check translations | [Development checks](docs/development.md#checks) |
| Understand route planning | [How the planner recommends a sequence](docs/development.md#how-a-sequence-is-recommended) |
| Configure integrations | [Service settings](docs/development.md#configuration-and-data) · [Vision pipeline](vision/README.md) · [Server API](docs/development.md#server-api) |
| Host a private demo | [Vercel setup](docs/development.md#hosting-on-vercel) · [Demo walkthrough](docs/development.md#sponsor-demo) |

## License and credits

Obuzabe is licensed under [AGPL-3.0](LICENSE). The sample wall uses a cropped and resized [photograph by Miyuki Meinaka](https://commons.wikimedia.org/wiki/File:Bouldering_Wall_in_Nikkan_Arena_Tochigi.jpg). See [model and data credits](vision/models/README.md) for the hold detectors, segmenter and separately licensed grip classifier. The app’s **Credits** panel lists additional data sources and licenses.
