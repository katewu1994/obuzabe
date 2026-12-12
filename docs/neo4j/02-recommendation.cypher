// The last saved reader recommendation in this mode. Step 0 ends Prep.
MATCH (:Climber {id:'me'})-[r:RECOMMENDED {mode:'baseline'}]->(p:Profile:Obuzabe {id:'slate:162:1.00'})
WHERE r.version=p.version
UNWIND range(1, size(r.stateIds)-1) AS i
WITH r, i, r.stateIds[i-1] AS u, r.stateIds[i] AS v
MATCH move = (:State:Obuzabe {uid:u})-[m:MOVE]->(:State:Obuzabe {uid:v})
RETURN move, i-toInteger(r.prep) AS step, m.limb AS limb, m.toHold AS hold,
       m.signature AS signature, r.totalCost AS totalCost, r.updatedAt AS savedAt
ORDER BY step LIMIT 100;
