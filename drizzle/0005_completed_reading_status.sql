-- Historical completed jobs predate automatic status updates. Preserve any
-- record a member has edited, because its manual reading intent is unknown.
WITH completed AS (
  SELECT a.team_id,a.document_id,
    (SELECT group_concat(text,'') FROM (
      SELECT p.text FROM team_artifact_parts p
      WHERE p.team_id=a.team_id AND p.key=a.key ORDER BY p.part
    )) AS card
  FROM team_artifacts a
  JOIN team_reading_jobs j ON j.team_id=a.team_id AND j.document_id=a.document_id
  WHERE a.key='card:'||a.document_id AND j.state='complete'
)
UPDATE team_documents AS d
SET metadata=json_set(metadata,'$.status','已读'),revision=revision+1
WHERE COALESCE(json_extract(metadata,'$.status'),'待读')='待读'
  AND json_type(metadata,'$.updated') IS NULL
  AND EXISTS (
    SELECT 1 FROM completed c WHERE c.team_id=d.team_id AND c.document_id=d.id
      AND CASE WHEN json_valid(c.card) THEN
        json_extract(c.card,'$.status')='complete'
        AND json_extract(c.card,'$.documentId')=d.id
        AND json_extract(c.card,'$.documentHash')=d.hash
        AND json_extract(c.card,'$.baseId')=d.base_id
        AND length(trim(json_extract(c.card,'$.card.summary'))) > 0
        AND json_array_length(c.card,'$.card.evidence') > 0
        AND json_extract(c.card,'$.coverage.totalCharacters')=d.characters
        AND json_extract(c.card,'$.coverage.processedCharacters')=d.characters
        AND json_extract(c.card,'$.coverage.totalParts') > 0
        AND json_extract(c.card,'$.coverage.totalParts')=json_extract(c.card,'$.coverage.processedParts')
      ELSE 0 END
  );
