-- Notion-origin submissions are separate from immutable web submissions.
CREATE TABLE notion_attempts (
 record_id TEXT PRIMARY KEY,
 owner TEXT NOT NULL DEFAULT 'learner',
 exam_id TEXT NOT NULL,
 question_id TEXT NOT NULL,
 state TEXT NOT NULL,
 source TEXT NOT NULL,
 title TEXT NOT NULL,
 question_version INTEGER,
 question_hash TEXT,
 score REAL,
 max REAL,
 verdict TEXT,
 feedback TEXT NOT NULL,
 user_answer TEXT NOT NULL,
 thought TEXT NOT NULL,
 submitted_at INTEGER NOT NULL,
 source_edited_at TEXT,
 active INTEGER NOT NULL DEFAULT 1,
 updated_at INTEGER NOT NULL
);
CREATE INDEX notion_attempt_exam_question ON notion_attempts(owner,exam_id,question_id,submitted_at DESC);
CREATE TABLE notion_attempt_results (
 exam_id TEXT NOT NULL,
 exam_version INTEGER NOT NULL,
 result TEXT NOT NULL,
 covered INTEGER NOT NULL,
 completed INTEGER NOT NULL,
 completion_state TEXT NOT NULL,
 submitted_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(exam_id,exam_version)
);
