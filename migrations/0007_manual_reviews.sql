-- Original submissions.result and all question/exam snapshots stay immutable.
CREATE TABLE submission_reviews (
 submission_id TEXT NOT NULL REFERENCES submissions(id),
 question_id TEXT NOT NULL,
 notion_record_id TEXT NOT NULL,
 source_hash TEXT NOT NULL,
 score REAL,
 verdict TEXT NOT NULL,
 explanation TEXT NOT NULL,
 source_edited_at TEXT,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(submission_id,question_id)
);
CREATE UNIQUE INDEX submission_review_record ON submission_reviews(notion_record_id);
CREATE TABLE submission_review_audit (
 id TEXT PRIMARY KEY,
 submission_id TEXT NOT NULL,
 question_id TEXT NOT NULL,
 notion_record_id TEXT NOT NULL,
 review TEXT NOT NULL,
 received_at INTEGER NOT NULL
);
CREATE INDEX submission_review_history ON submission_review_audit(submission_id,question_id,received_at);
CREATE TABLE submission_review_results (
 submission_id TEXT PRIMARY KEY REFERENCES submissions(id),
 result TEXT NOT NULL,
 updated_at INTEGER NOT NULL
);
