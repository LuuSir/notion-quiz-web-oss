CREATE TABLE knowledge_comments (
 id TEXT PRIMARY KEY,
 owner TEXT NOT NULL,
 client_id TEXT NOT NULL,
 page_id TEXT NOT NULL,
 text TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'queued',
 notion_comment_id TEXT,
 discussion_id TEXT,
 error TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 UNIQUE(owner,client_id)
);
CREATE INDEX knowledge_comments_recent ON knowledge_comments(owner,page_id,created_at DESC);
