# 逐题作答照片

## 用户行为

每道题支持从相册选择照片或直接拍照，最多3张。网页将照片绘制到画布并转换为JPEG，最长边2400px，尽量保留手写细节；输出不超过4MiB，原文件不超过25MiB。画布重新编码不保留原文件名和EXIF定位信息。浏览器无法解码的HEIC等格式需先转换。

照片先经登录后的Worker传入用户自己的Notion“网页作答图片 · 附件”子页面，交卷前可以预览和移除。立即附到该页面，避免Notion尚未被任何对象引用的临时文件上传过期。图片不放在公开对象桶，不增加VPS服务，也不把图片字节写进D1。

草稿仍按试卷ID、内容版本和原hash隔离。图片引用额外绑定题目ID和每题clientId；刷新后可以恢复同一个草稿已上传的照片。另一台设备没有该本机草稿身份，不会冒充跨设备自动草稿恢复。未交卷照片不自动删除；用户可在原草稿中移除。

交卷后，同一张照片同时出现在该题的Notion作答记录正文及该题页面评论的附件中。其他题的答案和评论不夹带这张照片。评论对应题目页面，不锚定正文中的特定文字选区。正文答案、“我的思路”和照片均按该题关联。

仅照片作答、没有文字或选项时，得分为null并进入人工复核；不做OCR或AI评分。客观题填写了文字或选项时仍按原规则判分，照片作为补充材料。简答题始终人工复核。交卷后的照片不能通过上传删除接口改动，以保留历史依据。

## 官方接口依据

- https://developers.notion.com/reference/create-a-comment.md：`attachments` 最多3项，使用 `{type:"file_upload",file_upload_id:"..."}`。
- https://developers.notion.com/reference/create-a-file-upload.md：创建single_part文件上传。
- https://developers.notion.com/reference/send-a-file-upload.md：通过multipart/form-data的file字段发送二进制。
- https://developers.notion.com/reference/delete-a-block.md：移除未交卷图片使用DELETE区块接口，移至Notion回收站；不能用PATCH archived参数替代。
- https://developers.notion.com/reference/file-upload.md：文件必须完成上传并附到至少一个对象，否则会过期；已引用的文件expiry_time为null。

使用固定的官方 `api.notion.com/v1` 路径上传，不将Notion Token交给浏览器，也不把凭据附到下载图片的存储域名。图片在独立附件页、作答记录和评论之间复用相同FileUpload，不重复上传原图。

## API与权限

- `PUT /api/uploads/:uuid?examId=...&examVersion=...&examHash=...&questionId=...&clientId=...`：二进制图片，Content-Type为image/jpeg、image/png或image/webp；UUID作为同次上传的幂等键。
- `GET /api/uploads`，携带同一组上下文参数：列出该题/该草稿的已保存图片。
- `GET /api/uploads/:uuid/content`：登录后代理图片内容。每次先验证会话和owner，解析Notion块最新临时下载地址，仅允许Notion文件存储HTTPS域名。响应为private/no-store和same-origin，不把带签名的远程URL返回前端。
- `DELETE /api/uploads/:uuid`：仅移除尚未交卷的照片，归档附件块并标记删除；已用于提交的图片返回409。

所有写接口验证同源Origin，文件头和声明MIME必须一致；不接受SVG、HTML或任意文件URL。每张图片最多4MiB，每题3张，上传入口每分钟8次，近24小时最多创建40个上传记录（移除不返还日额度）。上传与提交使用原Durable Object串行，检查真实快照和题目集合。

`ResponseItem.attachments` 是可选的最多3个图片ID。没有此字段的旧草稿、旧冻结提交及其请求hash保持兼容。提交前校验owner、试卷ID/版本/hash、题目ID、clientId和ready状态；成绩、图片占用、逐题写回任务在一个D1 batch中落库，避免跨题套用或重复认领。

## 持久化与故障恢复

迁移 `0004_answer_images.sql` 只新增answer_images及索引，不修改原快照或成绩。D1只保存图片身份、归属、大小、内容摘要、Notion文件/块ID、状态和提交ID，不保存图片字节或下载签名。

同一次上传ID、内容及上下文重复请求返回同一条记录，换内容复用ID返回409。若文件发送响应丢失，先从Notion读取文件状态；若附件块追加响应丢失，通过唯一caption标记核对已有块，不盲目重复追加。无法确定的追加结果返回409要求重试核对。上传创建响应丢失可能遗留尚未引用的临时文件，它由Notion过期机制处理，不把未知文件当成已保存。

作答记录和评论沿用原有唯一提交标记、阶段检查、丢失响应核对及重试，不因为带图而放宽幂等保护。`NOTION_UPLOAD_PAGE_ID` 应在 Wrangler 配置中填写；Integration密钥仍只用Cloudflare Secrets。附件页须保持原有Integration访问权限。
