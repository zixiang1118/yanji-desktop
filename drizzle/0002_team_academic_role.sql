-- Existing accounts choose their identity explicitly; group admin does not imply mentor.
ALTER TABLE team_users ADD COLUMN academic_role TEXT
  CHECK (academic_role IN ('mentor', 'student'));
