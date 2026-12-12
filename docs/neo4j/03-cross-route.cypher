// Exact and one-hop matches on the saved Slate recommendation. Skip Prep.
MATCH history = (c:Climber {id:'me'})-[:HAS_ATTEMPT]->(:Attempt {routeId:'coral'})
                -[:STUCK_ON]->(source:MoveSignature)
MATCH (c)-[r:RECOMMENDED {mode:'baseline'}]->(p:Profile:Obuzabe {id:'slate:162:1.00'})
WHERE r.version=p.version AND source.similarityVersion='obuzabe-similarity-v1'
WITH r, source, collect(history) AS attempts
UNWIND range(toInteger(r.prep)+1, size(r.stateIds)-1) AS i
WITH r, source, attempts, i, r.stateIds[i-1] AS u, r.stateIds[i] AS v
MATCH move = (:State:Obuzabe {uid:u})-[m:MOVE]->(:State:Obuzabe {uid:v})
MATCH similarity = (source)-[:SIMILAR_TO*0..1]->(target:MoveSignature)
WHERE target.key=m.signature AND all(e IN relationships(similarity) WHERE e.owner='obuzabe')
RETURN head(attempts) AS example, size(attempts) AS times, similarity, move,
       i-toInteger(r.prep) AS step, m.toHold AS hold, source.key AS remembered, target.key AS matched,
       CASE WHEN length(similarity)=0 THEN 1.0 ELSE relationships(similarity)[0].weight END AS weight,
       r.updatedAt AS savedAt
ORDER BY weight DESC, times DESC, step LIMIT 20;
