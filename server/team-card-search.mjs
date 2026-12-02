import { rows, reply } from './team-auth.mjs';

// Only final-card keys take part in retrieval. Checkpoints can be much larger.
// Generated cards normally fit in the first part. Older imports can span parts.
export async function cardIndexPage(db, teamId, after) {
  const records = await rows(db, `
    WITH page AS (
      SELECT d.id,d.base_id,d.hash,p.text
      FROM team_documents d JOIN team_artifacts a
        ON a.team_id=d.team_id AND a.document_id=d.id AND a.base_id=d.base_id AND a.key='card:' || d.id
      JOIN team_artifact_parts p ON p.team_id=a.team_id AND p.key=a.key AND p.part=0
      WHERE d.team_id=? AND d.id>? AND d.characters>0 ORDER BY d.id LIMIT 32
    )
    SELECT id,base_id,hash,
      CASE WHEN json_valid(text) THEN
        CASE WHEN json_extract(text,'$.status')='complete'
          AND json_extract(text,'$.documentHash')=hash
          AND json_extract(text,'$.documentId')=id AND json_extract(text,'$.baseId')=base_id
        THEN json_extract(text,'$.card') END
      ELSE NULL END AS card, NOT json_valid(text) AS multipart
    FROM page ORDER BY id`, teamId, after || '');
  const items = [];
  for (const row of records) {
    let card;
    if (row.multipart) {
      const parts = await rows(db, 'SELECT text FROM team_artifact_parts WHERE team_id=? AND key=? ORDER BY part', teamId, 'card:'+row.id);
      let record;
      try { record = JSON.parse(parts.map(part => part.text).join('')); } catch { continue; }
      if (record.status==='complete' && record.documentId===row.id && record.documentHash===row.hash && record.baseId===row.base_id) card=record.card;
    } else if (row.card) {
      try { card=JSON.parse(row.card); } catch { continue; }
    }
    if (!card || typeof card.summary!=='string' || !card.summary.trim()) continue;
    const fields=[...(Array.isArray(card.keywords)?card.keywords.slice(0,12):[]),card.researchQuestion,card.methods,card.findings,card.limitations,card.summary];
    items.push({documentId:row.id,baseId:row.base_id,hash:row.hash,searchText:fields.filter(field=>typeof field==='string').map(field=>field.slice(0,600)).join('\n').slice(0,3600)});
  }
  return reply({items,next:records.length===32?records.at(-1).id:null});
}
