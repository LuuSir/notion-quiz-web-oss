# 试卷目录、元数据与内容版本

## Schema 依据

示例结构见 `schema.example.json`。课程、试卷类型、综合难度、出卷方式和试卷状态为 Select；章节、专题、学习目标为 Rich Text；日期、计划截止为 Date；覆盖知识点 Relation 指向知识节点数据源。缺失值保留 null，不从标题猜测。

## 存储与版本

`0003_exam_metadata.sql` 是增量迁移，不重建 D1，不删除提交，不覆盖旧快照 JSON 或原 hash。

- `exam_versions` 继续保存不可变题目与评分快照，新增 `content_hash`。新内容哈希只包含按顺序排列的题目 ID、版本及哈希，不含标题或其他元数据。
- `exam_metadata` 保存当前可搜索元数据，以及 metadata_hash / metadata_revision。
- `exam_knowledge_points` 使用独立关系行和反向索引，按完整知识节点 Page ID 精确筛选。
- 迁移先为旧记录创建只含已有可靠数据的目录行；其他属性保持 null。管理员通过 `node scripts/admin.mjs backfill` 触发持久化任务，从 Notion 读取真实属性，并为旧版本计算 content_hash。该流程不改变原 wire hash、快照 JSON、创建时间或作答记录。
- 原 hash 同时承担旧草稿/提交校验键，因此旧试卷内容未改变时保留它。新增加的 contentHash 才是统一的题目内容摘要，不要求旧 hash 与 contentHash 相等。
- 标题、日期、课程、章节、专题、类型、难度、学习目标、截止时间和知识点关联的变化只更新目录，不生成新内容版本；metadataRevision 仅在值变化时递增。
- 题目集合、顺序或题目发布版本变化才创建新快照。提交始终按请求携带的已存快照评分。已提交成绩、参考答案及历史标题不会被后来的元数据修改改写。
- 题数来自实际题目关联数量；目录满分读取 Notion 的“满分”，未填写时为 null。答题页与评分继续使用快照中各题分值，不能由目录属性改写评分。

题目发布与每日排期互相独立。修改试卷日期不会修改题库题目的发布状态，也不会因为某题今天未被安排就把它改回制作中。

## 列表 API

`GET /api/exams` 仍需学习空间登录。每次搜索只查询 D1，不请求 Notion。

支持组合参数：q、course、chapter、topic、type、difficulty、knowledgePointId、dateFrom、dateTo、status、completion、view、sort、limit、cursor。关键词以字面子串匹配标题、章节和专题，百分号和下划线不作为通配符；其他文本筛选为精确匹配。

- view：all（API默认）、today、unfinished、history；网页默认 today。
- today：日期等于学习时区当天，且仍可作答。
- unfinished：可作答且还未完整提交，包含日期已过但未提交的试卷。
- history：计划日期早于今天，或有真实提交，或已撤销发布但有提交。过去的日期不等于已完成。
- completion：unsubmitted、submitted（包括待复核）、pending_review、completed（已评分）。
- sort：date_desc、date_asc、published_desc、questions_desc、difficulty_asc。日期排序按计划日期；最近发布按内容版本首次保存时间，元数据更新不重排发布时间。难度顺序基础、应用、综合、混合，缺省在最后；日期缺省也在最后。
- limit：默认20，范围1–50。游标使用排序值和 Page ID 做稳定的键集分页，并绑定筛选条件、排序及学习日期；错误游标或跨筛选复用返回400。

所有参数校验长度、类型和范围，SQL值使用绑定参数，排序表达式来自固定白名单。响应为 items、nextCursor、today、timeZone，并暂时保留 exams 摘要别名兼容已有客户端。摘要包含元数据、版本/hash/contentHash、metadataRevision、完成标记、completionState、lastSubmissionId、canAnswer、publishedAt，不包含题目答案、评分规则或凭据。

`GET /api/exams/:id` 返回当前公开元数据和经白名单筛选的题目，也返回学习时区。已撤销发布的试卷仍拒绝打开或新建提交；有权限的既有成绩仍可通过 `/api/attempts/:id` 读取，前端不绕过此规则。

## 完成状态与草稿

现有项目是一个私有学习主体 learner，没有多人账号系统。状态按网页提交和 [Notion 作答记录](NOTION-SUBMISSIONS.md) 共同判定，与 Notion“试卷状态”分开。

- 无提交：not_submitted，网页称“未提交”。无法由服务端证明从未打开或从未在另一台设备写草稿，不声称“未开始”。
- 有提交且 pending > 0：pending_review。
- 有提交且明确 pending = 0：completed。
- 旧提交若缺少可验证的评分进度：submitted，不臆断最终完成。

兼容字段 completed 表示“已有成功提交”，包含待复核；最终判分状态使用 completionState。Notion人工评分通过匹配作答记录、原版本及快照哈希的独立复核记录回流；列表按有效成绩计算，不能仅凭Notion试卷“已完成”标记伪造个人完成。详见 MANUAL-REVIEWS.md。

本机草稿仍按 exam ID / 版本 / 原 hash 隔离，卡片可额外标注“本机草稿”。服务端不提供不可靠的跨设备“进行中”筛选。查看历史成绩不创建新作答；“再次练习”仅在仍可作答时创建新的本地客户端提交ID，真正交卷才产生新成绩。

## 网页行为与配置

移动端默认折叠筛选面板，包含课程、章节、专题、试卷类型、综合难度、作答状态、日期范围、发布状态及可选知识节点ID。搜索有350毫秒防抖；切换查询取消旧请求，防止迟到响应覆盖新筛选。搜索、筛选和排序写入 URL，刷新、返回和内部链接可恢复；每次切换条件重置游标，加载更多保持已加载结果。

学习日期由 `LEARNING_TIME_ZONE` 控制，默认 Asia/Shanghai，已同步到 Wrangler 配置。所有数据库读写及 Webhook 仍受原登录、ADMIN_TOKEN、来源绑定与原始请求体验签保护，继续使用 Durable Object 串行和失败重试，不增加主轮询机制。
