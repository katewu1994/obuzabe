// The last saved reader recommendation in this mode. Step 0 ends Prep.
MATCH (:Climber {id:'me'})-[r:RECOMMENDED {mode:'baseline'}]->(p:Profile:Obuzabe {id:'slate:162:1.00'})
WHERE r.version=p.version
UNWIND range(1, size(r.stateIds)-1) AS i
WITH r, i, r.stateIds[i-1] AS u, r.stateIds[i] AS v
MATCH move = (:State:Obuzabe {uid:u})-[m:MOVE]->(:State:Obuzabe {uid:v})
RETURN move, i-toInteger(r.prep) AS step, m.limb AS limb, m.toHold AS hold,
       m.signature AS signature, i-toInteger(r.prep) IN r.demandingMoves AS demanding,
       r.peakBand AS peakBand, r.warningCount AS warningCount, r.armExtension AS armExtension,
       r.stable AS stable, r.fatigueCost AS fatigueCost, r.peakArmLoads AS peakArmLoads,
       i-toInteger(r.prep) IN r.recoverySteps AS recovery,
       r.totalCost AS totalCost, r.updatedAt AS savedAt
ORDER BY step LIMIT 100;
