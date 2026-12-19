# Saved Cypher for the demo

Run `pnpm seed` on the dedicated demo database before rehearsal. It installs
the signature key constraint and regenerates only Obuzabe's similarity links
from the same rules as the local planner. No credentials belong in these files.

For an existing seeded instance without these links, use `pnpm neo4j:similarity`.
It leaves existing relationships in place. Both `pnpm parity` and
`pnpm demo:check:full` roll back their transactions. Run a real read to
create the snapshot shown by these queries.

Use the Neo4j engine, record the Coral attempts, then read Slate at 162 cm
and 1.00 arm span in the reader. In Neo4j Browser, save each of these
read-only statements as a favorite. Replace `'me'` with the demo climber ID
if configured. Use a read-only account for the presentation.

1. [Coral history](01-history.cypher) shows recorded attempts and the associated movement signatures.
2. [Slate recommendation](02-recommendation.cypher) follows the ordered state IDs from the reader's final selection. Steps through zero are the approach from the mat. The displayed graph represents contact changes. Hip coordinates on those nodes precede any numerical refinement.
3. [Cross-route matches](03-cross-route.cypher) joins the numbered Slate moves to the Coral history by exact signature or a single outgoing similarity link. An exact match has weight 1. Similar moves have weight 0.5. Only the strongest matching history group is used by the reader. This query shows all matching groups.
4. [Climbing experience](04-experience.cypher) shows the latest eight recorded sequences with body settings and fixed support contacts. Select the checkbox before saving a send to record the selected sequence. A stuck report marks the last attempted step as failed and earlier steps as the approach. A plain send records completion only.

The reader keeps one latest successful snapshot per climber, profile and mode.
Change `'baseline'` to `'avoid'` or `'practice'` after running those choices.
Verify the time in `savedAt` with query 2 before interpreting an empty result
from query 3. Local fallback and comparison mode do not save a recommendation.
A failed save leaves the previous snapshot intact. A reset or preset clears the
climber's snapshots. Reseeding a changed profile hides older versions.

The planner reuses `MOVE.cost` for search and diversity penalties. Re-running
Dijkstra against those temporary values can return a different candidate.
Use the snapshot for playback order, cost and [stability metrics](../planning.md).
Query 2 marks demanding moves including setup. The peak band, warning count
and median arm extension apply to the whole saved sequence. A single move
can contribute two warnings and appears only once in the demanding move list.
The fatigue cost estimates repeated arm effort. Peak loads are ordered left
then right. Recovery marks a drop in estimated load at a supported stance.
