// Latest eight recorded sequences for one climber. Legacy events without a
// sequence are omitted. The approach to a failure is distinct from a send.
MATCH (:Climber {id:'me'})-[:HAS_ATTEMPT|HAS_SEND]->(event)
WHERE event.ape IS NOT NULL
WITH event ORDER BY event.at DESC, event.id LIMIT 8
MATCH (event)-[m:ATTEMPTED|COMPLETED]->(sig:MoveSignature)
OPTIONAL MATCH (event)-[st:STUCK_ON]->(sig)
WHERE st.step=m.step
RETURN event.id AS eventId, event.at AS recordedAt, event.routeId AS route,
       event.heightCm AS heightCm, event.ape AS ape, event.mobility AS mobility,
       m.step AS step,
       CASE WHEN type(m)='COMPLETED' THEN 'sent'
            WHEN st IS NOT NULL THEN 'stuck' ELSE 'approach' END AS outcome,
       st.reason AS reason, m.limb AS limb, m.direction AS direction,
       m.fromHold AS source, m.holdId AS target, m.shape AS shape,
       m.support AS fixedContacts, sig.key AS signature,
       m.fromUid AS previousState, m.toUid AS targetState
ORDER BY recordedAt DESC, eventId, step;
