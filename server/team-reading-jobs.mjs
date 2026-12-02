import {deny, field, first, guardedBatch, jsonBody, reply, rows, statement, uid} from './team-auth.mjs';

const leaseMilliseconds = 90_000;
const retryDelay = 60_000;
const maxFailures = 2;

export function readingLeaseCheck(teamId, user, documentId, lease) {
  if (lease) {
    return {
      sql: "EXISTS(SELECT 1 FROM team_reading_jobs WHERE team_id=? AND document_id=? AND state='reading' AND owner=? AND lease=? AND expires>?)",
      args: [teamId, documentId, user.id, field(lease, '阅读任务凭据', 64), Date.now()]
    };
  }
  // Imports and older clients can still save a card when no worker owns it.
  return {
    sql: "NOT EXISTS(SELECT 1 FROM team_reading_jobs WHERE team_id=? AND document_id=? AND state='reading' AND expires>?)",
    args: [teamId, documentId, Date.now()]
  };
}

async function claim(db, user, teamId) {
  const now = Date.now(), lease = uid();
  await guardedBatch(db, user, teamId, [
    statement(db, `INSERT INTO team_reading_jobs(team_id,document_id,priority)
      SELECT d.team_id,d.id,0 FROM team_documents d
      LEFT JOIN team_reading_jobs j ON j.team_id=d.team_id AND j.document_id=d.id
      WHERE d.team_id=? AND d.characters>0 AND j.document_id IS NULL
      ORDER BY d.id LIMIT 20`, teamId),
    statement(db, `UPDATE team_reading_jobs SET state='reading',owner=?,lease=?,expires=?
      WHERE team_id=? AND document_id=(
        SELECT document_id FROM team_reading_jobs
        WHERE team_id=? AND ((state='queued' AND available_at<=?) OR (state='reading' AND expires<=?))
        ORDER BY priority DESC, available_at, document_id LIMIT 1
      ) AND NOT EXISTS(SELECT 1 FROM team_reading_jobs WHERE team_id=? AND state='reading' AND expires>?)`,
      user.id, lease, now+leaseMilliseconds, teamId, teamId, now, now, teamId, now)
  ]);
  const job = await first(db, `SELECT d.id AS documentId,d.base_id AS baseId,b.metadata
    FROM team_reading_jobs j JOIN team_documents d ON d.team_id=j.team_id AND d.id=j.document_id
    JOIN team_bases b ON b.team_id=d.team_id AND b.id=d.base_id
    WHERE j.team_id=? AND j.lease=?`, teamId, lease);
  return job ? {documentId:job.documentId, base:JSON.parse(job.metadata), lease} : null;
}

async function completedCardCheck(db,teamId,documentId,signature) {
  const key='card:'+documentId;
  const parts=await rows(db,`SELECT p.text,a.revision,d.hash,d.base_id,d.characters
    FROM team_artifacts a JOIN team_artifact_parts p ON p.team_id=a.team_id AND p.key=a.key
    JOIN team_documents d ON d.team_id=a.team_id AND d.id=a.document_id
    WHERE a.team_id=? AND a.key=? AND a.document_id=? ORDER BY p.part`,teamId,key,documentId);
  const doc=parts[0];
  const card=doc && JSON.parse(parts.map(part=>part.text).join(''));
  const coverage=card?.coverage;
  if (!doc || !signature || card.sourceSignature!==signature || card.status!=='complete' ||
    card.documentId!==documentId || card.baseId!==doc.base_id || card.documentHash!==doc.hash ||
    typeof card.card?.summary!=='string' || !card.card.summary.trim() || !card.card.evidence?.length ||
    coverage?.totalCharacters!==doc.characters ||
    coverage.processedCharacters!==doc.characters || !coverage.totalParts || coverage.processedParts!==coverage.totalParts) {
    deny('文献卡仍未完成或内容已更新。',409);
  }
  return {sql:'EXISTS(SELECT 1 FROM team_artifacts WHERE team_id=? AND key=? AND revision=?)',args:[teamId,key,doc.revision]};
}

export async function handleReadingJobs(request, db, user, teamId, path) {
  if (path==='/reading-jobs' && request.method==='GET') {
    const jobs = await rows(db, `SELECT d.id AS documentId,d.characters,COALESCE(j.state,'queued') AS state,
      COALESCE(j.attempts,0) AS attempts,COALESCE(j.available_at,0) AS availableAt
      FROM team_documents d LEFT JOIN team_reading_jobs j ON d.team_id=j.team_id AND d.id=j.document_id
      WHERE d.team_id=? AND d.characters>0 ORDER BY d.id`, teamId);
    return reply({jobs});
  }
  if (request.method!=='POST') deny('不支持的阅读任务操作。',405);
  const body = await jsonBody(request,2048);
  if (path==='/reading-jobs/claim') return reply({job:await claim(db,user,teamId)});
  const documentId = field(body.documentId,'文献标识',160);
  if (path==='/reading-jobs/retry') {
    await guardedBatch(db,user,teamId,[statement(db,`UPDATE team_reading_jobs SET
      state='queued',attempts=0,available_at=0,priority=2
      WHERE team_id=? AND document_id=? AND state IN ('failed','queued')`,teamId,documentId)]);
    return reply({ok:true});
  }
  const lease = field(body.lease,'阅读任务凭据',64);
  const checks = [readingLeaseCheck(teamId,user,documentId,lease)];
  const where = ' WHERE team_id=? AND document_id=?';
  let update, extra=[];
  switch (path) {
    case '/reading-jobs/renew':
      update = statement(db,'UPDATE team_reading_jobs SET expires=?'+where,Date.now()+leaseMilliseconds,teamId,documentId);
      break;
    case '/reading-jobs/finish':
      checks.push(await completedCardCheck(db,teamId,documentId,body.sourceSignature));
      // Update only the status on the current row, not a stale copy of its
      // metadata. The revision protects an already-open editing form.
      extra.push(statement(db,"UPDATE team_documents SET metadata=json_set(metadata,'$.status','已读'),revision=revision+1 WHERE team_id=? AND id=? AND COALESCE(json_extract(metadata,'$.status'),'待读')!='已读'",teamId,documentId));
      update = statement(db,"UPDATE team_reading_jobs SET state='complete',attempts=0,available_at=0,owner=NULL,lease=NULL,expires=0"+where,teamId,documentId);
      break;
    case '/reading-jobs/release':
      // A shared cooldown prevents another browser from immediately reclaiming
      // a task after a transient model-service failure. Pauses release promptly.
      {const delay=Number.isSafeInteger(body.retryAfterMs)?Math.max(0,Math.min(60_000,body.retryAfterMs)):0;
      update = statement(db,"UPDATE team_reading_jobs SET state='queued',available_at=?,owner=NULL,lease=NULL,expires=0"+where,delay?Date.now()+delay:0,teamId,documentId);}
      break;
    case '/reading-jobs/fail':
      update = statement(db,`UPDATE team_reading_jobs SET state=CASE WHEN attempts+1>=? THEN 'failed' ELSE 'queued' END,
        attempts=attempts+1,available_at=?,owner=NULL,lease=NULL,expires=0`+where,maxFailures,Date.now()+retryDelay,teamId,documentId);
      break;
    default: deny('阅读任务操作不存在。',404);
  }
  await guardedBatch(db,user,teamId,[...extra,update],checks);
  return reply({ok:true});
}
