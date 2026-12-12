-- Additive migration: never rewrite snapshot JSON, old wire hashes or submissions.
ALTER TABLE exam_versions ADD COLUMN content_hash TEXT;
CREATE TABLE exam_metadata (
 exam_id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 date TEXT,
 course TEXT,
 chapter TEXT,
 topic TEXT,
 exam_type TEXT,
 difficulty TEXT,
 status TEXT,
 generation_method TEXT,
 question_count INTEGER NOT NULL DEFAULT 0,
 total_points REAL,
 learning_goal TEXT,
 deadline TEXT,
 metadata_hash TEXT,
 metadata_revision INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL
);
CREATE TABLE exam_knowledge_points (
 exam_id TEXT NOT NULL REFERENCES exam_metadata(exam_id) ON DELETE CASCADE,
 knowledge_point_id TEXT NOT NULL,
 PRIMARY KEY(exam_id,knowledge_point_id)
);
CREATE INDEX exam_knowledge_lookup ON exam_knowledge_points(knowledge_point_id,exam_id);
CREATE INDEX exam_metadata_date ON exam_metadata(date,exam_id);
CREATE INDEX exam_metadata_course_date ON exam_metadata(course,date,exam_id);
CREATE INDEX exam_metadata_type_date ON exam_metadata(exam_type,date,exam_id);
CREATE INDEX exam_metadata_difficulty ON exam_metadata(difficulty,exam_id);
CREATE INDEX submissions_owner_exam_recent ON submissions(owner,exam_id,created_at DESC,id DESC);
CREATE INDEX exam_versions_recent ON exam_versions(created_at DESC,id);
-- Safe fallback for already-published snapshots. Unknown Notion attributes remain
-- NULL, not guessed from titles. An authenticated backfill reads their real values.
INSERT INTO exam_metadata(exam_id,title,question_count,updated_at)
 SELECT v.id,v.title,COALESCE(json_array_length(v.data,'$.questions'),0),v.created_at
 FROM exam_versions v
 WHERE v.version=(SELECT MAX(x.version) FROM exam_versions x WHERE x.id=v.id);
