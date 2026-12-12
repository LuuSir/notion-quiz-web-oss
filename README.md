# 知行 · Notion Quiz Web

把 Notion 题库变成适合手机答题的学习空间。用 React 和 TypeScript 构建页面，Cloudflare Workers 处理登录、同步和判分，D1 保存不可变试卷快照和作答，Durable Object 串行处理写入。支持单用户使用，无需模型 API。

- 在 Notion 关联题目并安排试卷。按学习日、完成状态、课程、章节、知识点等组合筛选。
- 每题独立填写答案、思路和自评，支持拍照、草稿恢复、失败重试。参考答案在交卷后才返回。
- 客观题由服务端判分，简答题和仅照片的答案支持在 Notion 复核。网页和 Notion 直接提交均可计入进度。
- 可选的知识目录是独立 Worker，允许公开阅读和登录后评论。只需私人答题时无需部署它。

## 本地验证

使用 Node.js 24 和 npm。在项目根目录运行

```sh
npm ci
npm test
npm run lint
npm run build
```

测试使用本地 SQLite、[示例题目](test/questions.example.json) 和模拟 Notion API，运行测试无需账号。构建后可用 `npm run worker:dev` 启动本地 Worker。实际同步需要可用的 Notion 集成和数据源。

## 首次部署

1. 用 [示例字段](docs/schema.example.json) 建立知识节点、题库、试卷、作答记录、掌握进度和个人笔记六个数据源。文件用于说明字段和关联关系，`text` 对应 Notion 的 Rich text。将 [worker/types.ts](worker/types.ts) 的 `DS` 六项替换为自己的 Data Source ID，保留 UUID 连字符。示例 ID 只用于测试，实际 ID 请保留在私人部署副本中。
2. 在 Notion 创建内部集成，授权读取、插入和更新内容，读取和插入评论。将上述数据源及关联目标连接到集成。使用照片时，另建一个非公开附件页，并将页面 ID 写入 Wrangler 的 `NOTION_UPLOAD_PAGE_ID`。保持 `TEST_EXAM_ID` 为空，除非明确需要允许测试卷从准备中发布。
3. 运行 `npx wrangler login` 和 `npx wrangler d1 create notion-quiz-web`。将返回的数据库 ID 填入 [wrangler.jsonc](wrangler.jsonc) 对应的 DB 绑定，核对 Worker 名称。学习时区和换日时间由 `LEARNING_TIME_ZONE` 和 `LEARNING_DAY_START_HOUR` 控制。
4. 依次运行下列命令。分别设置独立的登录密码、会话密钥和管理令牌。Secret 在命令提示时输入，避免写入配置和命令历史。

```sh
npm run db:remote
npm run deploy
npx wrangler secret put NOTION_TOKEN
npx wrangler secret put APP_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ADMIN_TOKEN
```

5. 给管理脚本设置 `QUIZ_URL` 和 `QUIZ_ADMIN_TOKEN`。前者为部署后的 HTTPS 地址，不带结尾斜杠。后者通过本机密钥管理工具提供，值与 `ADMIN_TOKEN` 一致。先执行 `node scripts/admin.mjs schema` 检查字段和 Relation。生产配置不要提交到公开仓库。

## 接入 Webhook

1. 运行 `node scripts/admin.mjs bootstrap`，把十分钟有效的完整地址填到 Notion 集成的 Webhooks 页面。选择 page.created、page.properties_updated、page.content_updated、page.deleted 和 page.undeleted。
2. 收到验证请求后在私密终端运行 `node scripts/admin.mjs token`。将验证码填到 Notion 验证表单，再用 `npx wrangler secret put NOTION_VERIFICATION_TOKEN` 保存同一个值，最后执行 `node scripts/admin.mjs close`。
3. 修改一条测试题目的属性，运行 `node scripts/admin.mjs status`。核对 `observed_webhook_source` 的工作区、订阅和目标页面，执行 `node scripts/admin.mjs scope WORKSPACE_ID SUBSCRIPTION_ID`。绑定之前收到的已验签事件会提示需要配置来源，由 Notion 重试。
4. 用 `node scripts/admin.mjs sync` 初始化题库和试卷。此操作会回写发布版本和状态。用 `node scripts/admin.mjs reviews` 补读已有作答。日常同步由 Webhook 触发。

## 知识目录（可选）

这个入口会公开知识节点标题、摘要和关联信息。仅连接适合公开的资料，先运行 `node scripts/admin.mjs knowledge`。部署前完成以下设置。

- 在 `site/legacy-worknot.js` 中替换 `knowledge.example.com`、`your-site.notion.site` 和根路径的示例页面 ID。将 `site/index.ts` 中的目录链接、站点和练习域名也换成自己的值。
- 在 `worker/knowledge-comments.ts` 中同步设置评论来源域名，重新部署主服务。
- 在 `site/wrangler.jsonc` 核对两个服务绑定，配置自有域名或启用 workers.dev，然后运行 `npx wrangler deploy --config site/wrangler.jsonc`。详见[知识节点评论](docs/KNOWLEDGE-COMMENTS.md)。

## 运行说明

[试卷目录与版本](docs/EXAM-CATALOGUE.md) · [答题照片](docs/ANSWER-IMAGES.md) · [人工复核](docs/MANUAL-REVIEWS.md) · [Notion 直接提交](docs/NOTION-SUBMISSIONS.md)

D1 保存答案、思路、评分和同步任务。草稿保存在本机，照片保存在自己的 Notion。交卷后系统会为每道题创建 Notion 作答记录和题目评论。建议先用单独的示例题库核对写入范围。

## 许可

本项目代码采用 [MIT](LICENSE)。进度条改编自 [React Quiz Component](https://github.com/wingkwong/react-quiz-component)，见[原许可证](src/vendor/react-quiz-component.LICENSE)。可选站点包含 [Worknot](https://github.com/classmethod/worknot) 和 Fruition 的代码，见[原许可证](site/WORKNOT-LICENSE)。
