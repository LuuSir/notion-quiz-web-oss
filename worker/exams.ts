import { DS, Fault, type Env, type Exam, type ExamMetadata, type ExamSummary } from './types';
import { Notion, value, validateExamMetadataSchema } from './notion';
import { digest } from './security';
export const examTypes = ['每日练习', '专项复习', '错题重练', '模拟测试', '联调测试'];
export const difficulties = ['基础', '应用', '综合', '混合'];
export const publicationStates = ['准备中', '可作答', '已完成', '已归档'];
function calendarDate(env: Env, now: Date) {
    const timeZone = env.LEARNING_TIME_ZONE ?? 'Asia/Shanghai';
    try {
        const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
        return { date: ['year', 'month', 'day'].map(k => p.find(x => x.type === k)!.value).join('-'), hour: Number(p.find(x => x.type === 'hour')!.value), timeZone };
    }
    catch {
        throw new Fault('invalid_learning_time_zone', 503);
    }
}
export function learningDate(env: Env, now = new Date()) {
    const configured = env.LEARNING_DAY_START_HOUR ?? '5';
    if (!/^(?:[01]?\d|2[0-3])$/.test(configured)) throw new Fault('invalid_learning_day_start_hour', 503);
    const dayStartHour = Number(configured), local = calendarDate(env, now);
    let today = local.date;
    if (local.hour < dayStartHour) {
        // Subtract a civil day so month/year/leap-day boundaries and DST work.
        const previous = new Date(local.date + 'T12:00:00Z');
        previous.setUTCDate(previous.getUTCDate() - 1);
        today = previous.toISOString().slice(0, 10);
    }
    return { today, timeZone: local.timeZone, dayStartHour };
}
export function contentDigest(exam: Pick<Exam, 'questions'>) { return digest(JSON.stringify(exam.questions.map(q => ({ id: q.id, version: q.version, hash: q.hash })))); }
function nullable(p: any, name: string): string | null { const v = value(p, name); return typeof v === 'string' && v !== '' ? v : null; }
export async function readMetadata(n: Notion, p: any, questionCount: number, env: Env): Promise<ExamMetadata> {
    validateExamMetadataSchema(await n.api('/data_sources/' + DS.exams));
    const rawDate = p.properties['日期']?.date?.start ?? null;
    if (rawDate !== null && (typeof rawDate !== 'string' || !Number.isFinite(Date.parse(rawDate))))
        throw new Fault('invalid_exam_date', 422);
    const rawDeadline = p.properties['计划截止']?.date?.start ?? null;
    if (rawDeadline !== null && (typeof rawDeadline !== 'string' || !Number.isFinite(Date.parse(rawDeadline))))
        throw new Fault('invalid_exam_deadline', 422);
    const ids = p.properties['覆盖知识点'] ? await n.relations(p, '覆盖知识点') : [];
    const points = p.properties['满分']?.number ?? null;
    if (points !== null && (typeof points !== 'number' || !Number.isFinite(points) || points < 0))
        throw new Fault('invalid_exam_total', 422);
    return { title: value(p, '试卷名称'), date: rawDate ? (rawDate.length === 10 ? rawDate : calendarDate(env, new Date(rawDate)).date) : null, course: nullable(p, '课程'), chapter: nullable(p, '章节'), topic: nullable(p, '专题'), examType: nullable(p, '试卷类型'), difficulty: nullable(p, '综合难度'), knowledgePointIds: [...new Set<string>(ids)].sort(), status: nullable(p, '试卷状态'), generationMethod: nullable(p, '出卷方式'), questionCount, totalPoints: points, learningGoal: nullable(p, '学习目标'), deadline: rawDeadline };
}
export async function storeMetadata(env: Env, id: string, m: ExamMetadata) {
    const hash = await digest(JSON.stringify(m)), values = [id, m.title, m.date, m.course, m.chapter, m.topic, m.examType, m.difficulty, m.status, m.generationMethod, m.questionCount, m.totalPoints, m.learningGoal, m.deadline, hash, Date.now()];
    const statements = [env.DB.prepare(`INSERT INTO exam_metadata(exam_id,title,date,course,chapter,topic,exam_type,difficulty,status,generation_method,question_count,total_points,learning_goal,deadline,metadata_hash,updated_at,metadata_revision)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(exam_id) DO UPDATE SET title=excluded.title,date=excluded.date,course=excluded.course,chapter=excluded.chapter,topic=excluded.topic,exam_type=excluded.exam_type,difficulty=excluded.difficulty,status=excluded.status,generation_method=excluded.generation_method,question_count=excluded.question_count,total_points=excluded.total_points,learning_goal=excluded.learning_goal,deadline=excluded.deadline,updated_at=excluded.updated_at,metadata_hash=excluded.metadata_hash,metadata_revision=exam_metadata.metadata_revision+CASE WHEN exam_metadata.metadata_hash IS excluded.metadata_hash THEN 0 ELSE 1 END`).bind(...values), env.DB.prepare('DELETE FROM exam_knowledge_points WHERE exam_id=?').bind(id)];
    for (let i = 0; i < m.knowledgePointIds.length; i += 40) {
        const ids = m.knowledgePointIds.slice(i, i + 40);
        statements.push(env.DB.prepare('INSERT INTO exam_knowledge_points(exam_id,knowledge_point_id) VALUES ' + ids.map(() => '(?,?)').join(',')).bind(...ids.flatMap(k => [id, k])));
    }
    await env.DB.batch(statements);
}
function metadata(row: any, ids: string[]): ExamMetadata { return { title: row.title, date: row.date, course: row.course, chapter: row.chapter, topic: row.topic, examType: row.exam_type, difficulty: row.difficulty, knowledgePointIds: ids, status: row.status, generationMethod: row.generation_method, questionCount: row.question_count, totalPoints: row.total_points, learningGoal: row.learning_goal, deadline: row.deadline }; }
export async function currentMetadata(env: Env, id: string) { const row = await env.DB.prepare('SELECT * FROM exam_metadata WHERE exam_id=?').bind(id).first<any>(); if (!row)
    return; const ids = await env.DB.prepare('SELECT knowledge_point_id FROM exam_knowledge_points WHERE exam_id=? ORDER BY knowledge_point_id').bind(id).all<{
    knowledge_point_id: string;
}>(); return { ...metadata(row, ids.results.map(x => x.knowledge_point_id)), metadataRevision: row.metadata_revision }; }
const visible = `WITH base AS (
 SELECT m.*,v.version,v.hash,v.content_hash,v.active,v.created_at AS published_at,s.id AS web_submission_id,
 COALESCE(rr.result,s.result) AS web_result,n.covered AS notion_count,n.completed AS notion_complete,n.completion_state AS notion_state,
 CASE WHEN COALESCE(n.covered,0)>0 AND (s.id IS NULL OR (n.completed=1 AND n.submitted_at>s.created_at)) THEN 1 ELSE 0 END AS use_notion
 FROM exam_metadata m JOIN exam_versions v ON v.id=m.exam_id AND v.version=(SELECT x.version FROM exam_versions x WHERE x.id=m.exam_id ORDER BY x.active DESC,x.version DESC LIMIT 1)
 LEFT JOIN submissions s ON s.id=(SELECT a.id FROM submissions a WHERE a.owner=? AND a.exam_id=m.exam_id ORDER BY a.created_at DESC,a.id DESC LIMIT 1)
 LEFT JOIN submission_review_results rr ON rr.submission_id=s.id
 LEFT JOIN notion_attempt_results n ON n.exam_id=m.exam_id AND n.exam_version=v.version
), visible AS (
 SELECT *,CASE WHEN use_notion=1 THEN NULL ELSE web_submission_id END AS last_submission_id,
 CASE WHEN use_notion=1 THEN notion_complete ELSE web_submission_id IS NOT NULL END AS is_complete,
 CASE WHEN use_notion=1 THEN 'notion' WHEN web_submission_id IS NOT NULL THEN 'web' ELSE NULL END AS submission_source,
 CASE WHEN use_notion=1 THEN exam_id ELSE NULL END AS notion_result_id,
 CASE WHEN use_notion=1 THEN notion_state WHEN web_submission_id IS NULL THEN 'not_submitted' WHEN json_type(web_result,'$.pending') IS NOT 'integer' THEN 'submitted' WHEN json_extract(web_result,'$.pending')>0 THEN 'pending_review' WHEN json_extract(web_result,'$.pending')=0 THEN 'completed' ELSE 'submitted' END AS completion_state
 FROM base WHERE active=1 OR web_submission_id IS NOT NULL OR COALESCE(notion_count,0)>0
)`;
const sorts = { date_desc: { expr: "COALESCE(date,'0000-00-00')", direction: 'DESC' }, date_asc: { expr: "COALESCE(date,'9999-12-31')", direction: 'ASC' }, published_desc: { expr: 'published_at', direction: 'DESC' }, questions_desc: { expr: 'question_count', direction: 'DESC' }, difficulty_asc: { expr: "CASE difficulty WHEN '基础' THEN 1 WHEN '应用' THEN 2 WHEN '综合' THEN 3 WHEN '混合' THEN 4 ELSE 5 END", direction: 'ASC' } } as const;
const allowed = ['q', 'course', 'chapter', 'topic', 'type', 'difficulty', 'knowledgePointId', 'dateFrom', 'dateTo', 'status', 'sort', 'limit', 'cursor', 'view', 'completion'];
function dateParam(s: string) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s; }
function pageId(s: string) { const hex = s.replaceAll('-', '').toLowerCase(); if (!/^[a-f0-9]{32}$/.test(hex) || !(s.length === 32 || /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s)))
    throw new Fault('invalid_knowledge_point_id'); return hex.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5'); }
export async function listExams(env: Env, params: URLSearchParams, owner = 'learner') {
    for (const k of params.keys())
        if (!allowed.includes(k) || params.getAll(k).length > 1)
            throw new Fault('invalid_filter:' + k);
    const f = Object.fromEntries([...params].filter(([, v]) => v !== ''));
    for (const [k, v] of Object.entries(f))
        if (v.length > (k === 'cursor' ? 2048 : k === 'q' ? 200 : 160) || /[\x00-\x1f]/.test(v))
            throw new Fault('invalid_filter:' + k);
    const sort = f.sort ?? 'date_desc';
    if (!Object.hasOwn(sorts, sort))
        throw new Fault('invalid_sort');
    const view = f.view ?? 'all';
    if (!['all', 'today', 'unfinished', 'history'].includes(view))
        throw new Fault('invalid_view');
    if (f.type && !examTypes.includes(f.type))
        throw new Fault('invalid_exam_type');
    if (f.difficulty && !difficulties.includes(f.difficulty))
        throw new Fault('invalid_difficulty');
    if (f.status && !publicationStates.includes(f.status))
        throw new Fault('invalid_status');
    if (f.completion && !['unsubmitted', 'submitted', 'pending_review', 'completed'].includes(f.completion))
        throw new Fault('invalid_completion');
    for (const k of ['dateFrom', 'dateTo'])
        if (f[k] && !dateParam(f[k]))
            throw new Fault('invalid_date');
    if (f.dateFrom && f.dateTo && f.dateFrom > f.dateTo)
        throw new Fault('invalid_date_range');
    if (f.limit && !/^\d{1,3}$/.test(f.limit))
        throw new Fault('invalid_limit');
    const limit = Number(f.limit ?? 20);
    if (limit < 1 || limit > 50)
        throw new Fault('invalid_limit');
    const { today, timeZone, dayStartHour } = learningDate(env), conditions: string[] = [], args: unknown[] = [owner];
    if (view === 'today') {
        conditions.push('active=1 AND date=?');
        args.push(today);
    }
    if (view === 'unfinished')
        conditions.push('active=1 AND is_complete=0');
    if (view === 'history') {
        conditions.push('(date<? OR web_submission_id IS NOT NULL OR COALESCE(notion_count,0)>0 OR active=0)');
        args.push(today);
    }
    if (f.q) {
        const pattern = '%' + f.q.replace(/[\\%_]/g, '\\$&') + '%';
        conditions.push("(title LIKE ? ESCAPE '\\' OR chapter LIKE ? ESCAPE '\\' OR topic LIKE ? ESCAPE '\\')");
        args.push(pattern, pattern, pattern);
    }
    for (const [param, column] of [['course', 'course'], ['chapter', 'chapter'], ['topic', 'topic'], ['type', 'exam_type'], ['difficulty', 'difficulty'], ['status', 'status']])
        if (f[param]) {
            conditions.push(column + '=?');
            args.push(f[param]);
        }
    if (f.knowledgePointId) {
        conditions.push('EXISTS(SELECT 1 FROM exam_knowledge_points k WHERE k.exam_id=visible.exam_id AND k.knowledge_point_id=?)');
        args.push(pageId(f.knowledgePointId));
    }
    if (f.dateFrom) {
        conditions.push('date>=?');
        args.push(f.dateFrom);
    }
    if (f.dateTo) {
        conditions.push('date<=?');
        args.push(f.dateTo);
    }
    if (f.completion === 'unsubmitted')
        conditions.push('is_complete=0');
    else if (f.completion === 'submitted')
        conditions.push('is_complete=1');
    else if (f.completion) {
        conditions.push('completion_state=?');
        args.push(f.completion);
    }
    const filterHash = await digest(JSON.stringify({ ...Object.fromEntries(Object.entries(f).filter(([k]) => !['cursor', 'limit'].includes(k)).sort(([a], [b]) => a.localeCompare(b))), today, sort, view }));
    const { expr, direction } = sorts[sort as keyof typeof sorts];
    if (f.cursor) {
        let c: any;
        try {
            c = JSON.parse(atob(f.cursor.replace(/-/g, '+').replace(/_/g, '/')));
        }
        catch {
            throw new Fault('invalid_cursor');
        }
        const numeric = ['published_desc', 'questions_desc', 'difficulty_asc'].includes(sort);
        if (!c || typeof c !== 'object' || c.v !== 1 || c.sort !== sort || c.filterHash !== filterHash || typeof c.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(c.id) || (numeric ? (typeof c.key !== 'number' || !Number.isFinite(c.key)) : !(c.key === '0000-00-00' || dateParam(c.key))))
            throw new Fault('invalid_cursor');
        conditions.push(`(${expr},exam_id) ${direction === 'DESC' ? '<' : '>'} (?,?)`);
        args.push(c.key, c.id);
    }
    const rows = await env.DB.prepare(visible + ' SELECT *,(' + expr + ') AS sort_key FROM visible' + (conditions.length ? ' WHERE ' + conditions.join(' AND ') : '') + ` ORDER BY ${expr} ${direction},exam_id ${direction} LIMIT ?`).bind(...args, limit + 1).all<any>();
    const page = rows.results.slice(0, limit), ids = page.map(r => r.exam_id), relations = ids.length ? (await env.DB.prepare('SELECT exam_id,knowledge_point_id FROM exam_knowledge_points WHERE exam_id IN (' + ids.map(() => '?').join(',') + ') ORDER BY knowledge_point_id').bind(...ids).all<{
        exam_id: string;
        knowledge_point_id: string;
    }>()).results : [];
    const items: ExamSummary[] = page.map(r => ({ ...metadata(r, relations.filter(k => k.exam_id === r.exam_id).map(k => k.knowledge_point_id)), id: r.exam_id, version: r.version, hash: r.hash, contentHash: r.content_hash, metadataRevision: r.metadata_revision, completed: !!r.is_complete, completionState: r.completion_state, lastSubmissionId: r.last_submission_id, submissionSource:r.submission_source,notionResultId:r.notion_result_id, canAnswer: !!r.active, publishedAt: r.published_at }));
    const last = page.at(-1), nextCursor = rows.results.length > limit && last ? btoa(JSON.stringify({ v: 1, sort, filterHash, key: last.sort_key, id: last.exam_id })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : null;
    return { items, exams: items, nextCursor, today, timeZone, dayStartHour };
}
export async function examFilters(env: Env) { const rows = await env.DB.prepare(visible + ' SELECT DISTINCT course,chapter,topic FROM visible ORDER BY course,chapter,topic').bind('learner').all<any>(); const unique = (column: string) => [...new Set<string>(rows.results.map(r => r[column]).filter(Boolean))].sort(); return { courses: unique('course'), chapters: unique('chapter'), topics: unique('topic'), examTypes, difficulties, statuses: publicationStates, ...learningDate(env) }; }
