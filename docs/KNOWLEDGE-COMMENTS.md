# 知识节点的页面评论

## 使用

在自己部署的知识节点卡片点击“发表评论”；进入原生知识节点详情后也可点右下角“评论此知识节点”。详情页的按钮在原页面底部展开非模态输入框，不跳转、不锁定笔记滚动；右下角“知行首页”返回知识节点首页。可以收起后继续阅读，重新展开恢复本机草稿。列表卡片入口仍可进入独立编辑页。提交为该节点的 **Notion 页面评论**，不创建选区评论，也不回复任意其他讨论串。

首次在此站评论需用学习空间相同的访问密码登录。两个域名各自使用 Secure、HttpOnly、SameSite=Strict 的主机 Cookie，不跨域共享会话。公开阅读不要求登录，发送及发送记录均要求登录。Notion 中作者显示为集成，正文附带“发送自知行”来源链接。此功能仅发送评论，不承诺由现有 AI 服务回复；其机器人自身评论过滤仍应保留。

支持纯文字，单条上限8000字符；最多每分钟10次请求。草稿留在本设备 localStorage，不保存密码。发送前固定客户端编号和正文，遇网络错误点击“重试同一次发送”；刷新后继续查询同一任务，不创建另一次发送。“在此发送的评论”仅列此入口最近20条，不代表整个 Notion 页面的所有评论；完整讨论通过 Notion 链接打开。

## 数据、权限与去重

- 迁移 `0006_knowledge_comments.sql` 增加独立发送表、唯一 `(owner,client_id)` 和分页索引；不改试卷、题目快照或成绩。
- 已登录单一学习者使用原 `learner` 身份模型，未新增多用户权限假设。
- API 只接收 `{clientId,text}`，不接收 `block_id`、`discussion_id`、Token 或任意 Notion URL。
- 入队及实际发送均核对 D1 活跃知识节点及 Notion 实际父 data source、归档/删除状态。非知识节点不可写入。
- 独立任务由原 SyncCoordinator 串行执行，沿用持久化队列和退避重试。发送前记录 `comment_posting` 检查点；恢复时通过唯一来源链接查找页面评论，核对正文一致后认领已有结果。
- POST结果不明且暂找不到评论时进入 needs_review，停止盲目重发；通过现有管理员任务重试接口，仅在人工确认未发布后使用 confirm_absent。Notion明确4xx拒绝可安全重试，网络/5xx不能视为未发布。
- D1保存本人主动提交的评论文字以支持持久发送，不保存知识正文、图片字节、密码或 Notion Token。错误不向匿名用户暴露。
- 知识详情导航按照有效单一 `?p=` 优先确定目标；不是知识节点则隐藏评论按钮。原代理访问 Notion 前剥离学习空间 Cookie 和 Authorization。

## 接口与部署

主 Worker：

- `GET /api/knowledge/:pageId`：节点基本资料，须登录。
- `POST /api/knowledge/:pageId/comments`：入队，202；同请求完成后200。改变同客户端编号内容返回409。
- `GET /api/knowledge/:pageId/comments`：本人最近发送记录。
- `GET /api/knowledge/:pageId/comments/:id`：该节点本人发送进度。

notionsite同源路径为 `/_knowledge/api/...`。`KnowledgeCommentAPI` 服务入口仅转发上述路径和 login/me/logout；管理、答题、上传接口不可通过此绑定访问。原 Origin 必须保留，由主 Worker 校验；不伪造受信任 Origin。

部署前只读备份D1；应用0006迁移，先部署主 Worker，后 `npx wrangler deploy --config site/wrangler.jsonc`。COMMENT_API服务绑定不复制任何密钥，现有NOTION_TOKEN/notion须有读取及插入评论权限。
