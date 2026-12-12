-- Image bytes live in the user's Notion, not D1 or a public object bucket.
CREATE TABLE answer_images (
 id TEXT PRIMARY KEY,
 owner TEXT NOT NULL,
 exam_id TEXT NOT NULL,
 exam_version INTEGER NOT NULL,
 exam_hash TEXT NOT NULL,
 question_id TEXT NOT NULL,
 client_id TEXT NOT NULL,
 mime TEXT NOT NULL,
 size INTEGER NOT NULL,
 sha256 TEXT NOT NULL,
 filename TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'created',
 notion_file_id TEXT,
 notion_block_id TEXT,
 submission_id TEXT REFERENCES submissions(id),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE INDEX answer_images_draft ON answer_images(owner,exam_id,question_id,client_id,state);
CREATE INDEX answer_images_quota ON answer_images(owner,created_at);
CREATE INDEX answer_images_submission ON answer_images(submission_id);
