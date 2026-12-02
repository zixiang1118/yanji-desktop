CREATE TABLE team_reading_jobs (
  team_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','reading','failed','complete')),
  priority INTEGER NOT NULL DEFAULT 1,
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  owner TEXT,
  expires INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(team_id, document_id),
  FOREIGN KEY(team_id, document_id) REFERENCES team_documents(team_id, id) ON DELETE CASCADE
);
CREATE INDEX team_reading_available ON team_reading_jobs(team_id, state, priority, available_at);

CREATE TRIGGER team_reading_new AFTER INSERT ON team_documents WHEN NEW.characters>0
BEGIN
  INSERT INTO team_reading_jobs(team_id,document_id) VALUES(NEW.team_id,NEW.id);
END;

CREATE TRIGGER team_reading_changed AFTER UPDATE ON team_documents
WHEN OLD.hash IS NOT NEW.hash OR OLD.base_id IS NOT NEW.base_id
  OR json_extract(OLD.metadata,'$.coverage') IS NOT json_extract(NEW.metadata,'$.coverage')
  OR json_extract(OLD.metadata,'$.warnings') IS NOT json_extract(NEW.metadata,'$.warnings')
BEGIN
  DELETE FROM team_reading_jobs WHERE team_id=NEW.team_id AND document_id=NEW.id;
  INSERT INTO team_reading_jobs(team_id,document_id)
    SELECT NEW.team_id,NEW.id WHERE NEW.characters>0;
END;

CREATE TRIGGER team_reading_card_removed AFTER DELETE ON team_artifacts
WHEN OLD.key = 'card:' || OLD.document_id
BEGIN
  UPDATE team_reading_jobs SET state='queued', attempts=0, available_at=0
    WHERE team_id=OLD.team_id AND document_id=OLD.document_id AND state='complete';
END;

-- Restoring an older backup can replace a finished card with a partial or
-- unquoted version. Let the reader verify the restored card before reusing it.
CREATE TRIGGER team_reading_card_restored AFTER UPDATE OF revision ON team_artifacts
WHEN NEW.key = 'card:' || NEW.document_id
BEGIN
  UPDATE team_reading_jobs SET state='queued', attempts=0, available_at=0
    WHERE team_id=NEW.team_id AND document_id=NEW.document_id AND state='complete';
END;
