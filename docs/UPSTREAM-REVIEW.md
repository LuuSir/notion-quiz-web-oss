# React Quiz Component 源码审查

来源 https://github.com/wingkwong/react-quiz-component ，审查提交 `37d94f39d05362f4f6ad40d2647f9c04b2ff99c1`，版本2.1.0，MIT。

审查了 `src/lib/types.ts`、`core.tsx` 和进度条，以及公开的 useQuiz / QuizProvider API。Question 类型要求 correctAnswer，核心反馈与计分通过 correctAnswer 比对用户答案。因此不能把服务端标准答案传入组件或直接使用同一计分状态机；这会让浏览器在交卷前获取答案。

本项目保留其选择题交互、题目导航、进度和结果展示模式，基于其 MIT ProgressBar 组件适配中文无障碍标记，代码位于 `src/vendor/ProgressBar.tsx`，许可证一并保留。题型和答题状态独立扩展，判分完全移至 `worker/grading.ts`。没有声称直接使用原库的完整 Quiz 或无需答案的原生 headless API。未复制原库全部代码，也未伪造 correctAnswer 占位值。

前端仅以 PublicQuestion 白名单构造数据。题目 Notion 正文可能含参考答案或解析，所以正文只用于服务端读取检查，不向前端暴露。题干须维护在“题干”属性；选项须维护在各选项属性。Markdown 不执行原始 HTML，不下载远程图片，KaTeX trust=false。
