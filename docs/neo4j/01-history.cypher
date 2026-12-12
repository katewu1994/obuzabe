// Coral attempts of this demo climber, newest first.
MATCH history = (:Climber {id:'me'})-[:HAS_ATTEMPT]->(a:Attempt {routeId:'coral'})
                -[st:STUCK_ON]->(s:MoveSignature)
MATCH route = (a)-[:ON]->(:Route {id:'coral'})
RETURN history, route, a.at AS recordedAt, st.step AS step, st.holdId AS hold, s.key AS signature
ORDER BY recordedAt DESC LIMIT 8;
