CREATE TABLE knowledge_nodes (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 course TEXT,
 chapter TEXT,
 code TEXT,
 kind TEXT,
 review TEXT,
 concept TEXT,
 formula TEXT,
 source_url TEXT,
 source_location TEXT,
 course_order REAL,
 prerequisites TEXT NOT NULL DEFAULT '[]',
 active INTEGER NOT NULL DEFAULT 1,
 updated_at INTEGER NOT NULL
);
CREATE INDEX knowledge_nodes_course ON knowledge_nodes(active,course,course_order,id);
CREATE INDEX knowledge_nodes_chapter ON knowledge_nodes(active,chapter,id);
