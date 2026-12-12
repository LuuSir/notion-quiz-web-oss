import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { draftKey, readDraft } from './draft';
import type { ExamSummary } from '../worker/types';
const queryKeys = ['view', 'q', 'course', 'chapter', 'topic', 'type', 'difficulty', 'completion', 'dateFrom', 'dateTo', 'status', 'knowledgePointId', 'sort'];
function fromURL() { const raw = new URLSearchParams(location.search); return new URLSearchParams([...raw].filter(([key]) => queryKeys.includes(key))); }
const completionNames = { not_submitted: '未提交', submitted: '已提交', pending_review: '待复核', partially_submitted:'部分已提交', completed: '已完成' };
export default function ExamList({ onOpen, onResult, onLogout, busy }: {
    onOpen: (id: string, restart?: boolean) => void;
    onResult: (id: string,source?:'notion') => void;
    onLogout: () => void;
    busy: boolean;
}) {
    const [params, setParams] = useState(fromURL), [search, setSearch] = useState(() => fromURL().get('q') ?? ''), [items, setItems] = useState<ExamSummary[]>([]), [next, setNext] = useState<string | null>(null), [loading, setLoading] = useState(true), [more, setMore] = useState(false), [error, setError] = useState(''), [facets, setFacets] = useState<any>({}), [clock, setClock] = useState({ today: '', timeZone: 'Asia/Shanghai', dayStartHour: 5 });
    const request = useRef(0), loadController = useRef<AbortController | null>(null);
    const view = params.get('view') ?? 'today', query = params.toString(), filterCount = [...params].filter(([k, v]) => v && !['view', 'q', 'sort'].includes(k)).length;
    function change(patch: Record<string, string>) { const p = fromURL(); for (const [k, v] of Object.entries(patch))
        if (v)
            p.set(k, v);
        else
            p.delete(k); history.pushState(null, '', location.pathname + (p.size ? '?' + p.toString() : '')); setParams(p); }
    useEffect(() => { function restore() { const p = fromURL(); setParams(p); setSearch(p.get('q') ?? ''); } window.addEventListener('popstate', restore); return () => window.removeEventListener('popstate', restore); }, []);
    useEffect(() => { if (search.trim() === (params.get('q') ?? ''))
        return; const timer = setTimeout(() => change({ q: search.trim() }), 350); return () => clearTimeout(timer); }, [search, params]);
    useEffect(() => { const controller = new AbortController(); api('/exams/filters', 'GET', undefined, controller.signal).then(setFacets).catch(() => { }); return () => controller.abort(); }, []);
    useEffect(() => { loadController.current?.abort(); const controller = new AbortController(); loadController.current = controller; const generation = ++request.current; const p = new URLSearchParams(query); if (!p.has('view'))
        p.set('view', 'today'); p.set('limit', '20'); setLoading(true); setMore(false); setError(''); setItems([]); setNext(null); api('/exams?' + p, 'GET', undefined, controller.signal).then(b => { if (generation !== request.current)
        return; setItems(b.items ?? b.exams ?? []); setNext(b.nextCursor); setClock({ today: b.today ?? '', timeZone: b.timeZone ?? 'Asia/Shanghai', dayStartHour: b.dayStartHour ?? 5 }); }).catch(e => { if (e.name !== 'AbortError' && generation === request.current)
        setError(e.message); }).finally(() => { if (generation === request.current)
        setLoading(false); }); return () => controller.abort(); }, [query]);
    async function loadMore() { if (!next || more)
        return; const generation = request.current, p = new URLSearchParams(query); if (!p.has('view'))
        p.set('view', 'today'); p.set('limit', '20'); p.set('cursor', next); setMore(true); setError(''); try {
        const b = await api('/exams?' + p, 'GET', undefined, loadController.current?.signal);
        if (generation === request.current) {
            setItems(old => [...old, ...b.items.filter((e: ExamSummary) => !old.some(x => x.id === e.id))]);
            setNext(b.nextCursor);
        }
    }
    catch (e) {
        if ((e as Error).name !== 'AbortError' && generation === request.current)
            setError((e as Error).message);
    }
    finally {
        if (generation === request.current)
            setMore(false);
    } }
    function field(key: string, label: string, options: string[], placeholder = '全部') { return <label>{label}<select aria-label={label} value={params.get(key) ?? ''} onChange={e => change({ [key]: e.target.value })}><option value="">{placeholder}</option>{[...new Set([...options, ...(params.get(key) ? [params.get(key)!] : [])])].map(s => <option key={s}>{s}</option>)}</select></label>; }
    return <><div className="eyebrow">YOUR LEARNING DESK</div><h1>今天，认真想一题。</h1><p className="muted">找到今天的练习，也能回看每一次思考。</p><div className="section-title"><h2>我的试卷</h2><button onClick={onLogout}>退出登录</button></div>
 <nav className="exam-tabs" aria-label="试卷分类">{[['today', '今日练习'], ['unfinished', '未完成试卷'], ['history', '历史试卷'], ['all', '全部']].map(([id, label]) => <button key={id} aria-pressed={view === id} className={view === id ? 'active' : ''} onClick={() => change({ view: id })}>{label}</button>)}</nav>
 <p className="list-hint">{view === 'today' ? `${clock.today} · 学习日每天 ${String(clock.dayStartHour).padStart(2,'0')}:00 切换（${clock.timeZone==='Asia/Shanghai'?'北京时间':clock.timeZone}）` : view === 'unfinished' ? '尚未完整提交的可作答试卷，包含只提交了部分题目的练习。' : view === 'history' ? '过往日期或已有提交记录的试卷。日期过去不代表已经完成。' : '可访问的全部试卷及已有作答记录。'}</p>
 <div className="exam-toolbar"><label className="search-label"><span className="sr-only">搜索试卷名称、章节或专题</span><input type="search" value={search} maxLength={200} placeholder="搜索试卷名称、章节或专题" onChange={e => setSearch(e.target.value)}/></label><label className="sort-label"><span className="sr-only">排序方式</span><select aria-label="排序方式" value={params.get('sort') ?? 'date_desc'} onChange={e => change({ sort: e.target.value })}><option value="date_desc">日期最新</option><option value="date_asc">日期最早</option><option value="published_desc">最近发布</option><option value="questions_desc">题目数量</option><option value="difficulty_asc">难度从低到高</option></select></label></div>
 <details className="exam-filters"><summary>筛选条件{filterCount > 0 ? ` · ${filterCount} 项` : ''}<span>展开 / 收起</span></summary><div className="filter-grid">{field('course', '课程', facets.courses ?? [])}{field('chapter', '章节', facets.chapters ?? [])}{field('topic', '专题', facets.topics ?? [])}{field('type', '试卷类型', facets.examTypes ?? [])}{field('difficulty', '综合难度', facets.difficulties ?? [])}<label>我的作答状态<select aria-label="我的作答状态" value={params.get('completion') ?? ''} onChange={e => change({ completion: e.target.value })}><option value="">全部</option><option value="unsubmitted">未提交（含本机草稿）</option><option value="submitted">已提交（含待复核）</option><option value="pending_review">待复核</option><option value="completed">已完成（已评分）</option></select></label><label>开始日期<input type="date" value={params.get('dateFrom') ?? ''} onChange={e => change({ dateFrom: e.target.value })}/></label><label>结束日期<input type="date" value={params.get('dateTo') ?? ''} onChange={e => change({ dateTo: e.target.value })}/></label>{field('status', '发布状态', facets.statuses ?? [])}<label>知识节点 ID<input value={params.get('knowledgePointId') ?? ''} maxLength={36} placeholder="可选，Notion Page ID" onChange={e => change({ knowledgePointId: e.target.value })}/></label></div><p className="list-hint">难度顺序：基础 → 应用 → 综合 → 混合；未设置排在最后。草稿仅保存在当前设备，不作为全局进行中状态。</p><button onClick={() => { setSearch(''); const p = new URLSearchParams({ view }); history.pushState(null, '', '?' + p); setParams(p); }}>清除搜索与筛选</button></details>
 <div aria-live="polite" className="list-count">{loading ? '正在查找试卷…' : `已显示 ${items.length} 份试卷${next ? ' · 还有更多' : ''}`}</div>{error && <p role="alert" className="error">{error === 'invalid_date_range' ? '结束日期不能早于开始日期。' : error === 'invalid_knowledge_point_id' ? '请输入完整的 Notion 知识节点 Page ID。' : error}</p>}
 {!loading && !error && !items.length && <div className="empty">{view === 'today' ? '今天还没有符合条件的练习。可以查看未完成试卷或历史试卷。' : '没有找到符合条件的试卷，可以调整搜索或筛选。'}</div>}
 <div className="exam-grid">{items.map(e => { const draft = readDraft(draftKey(e.id, e.version, e.hash)), local = !!draft && !draft.resultId && draft.answers.some(a => a.thought || a.answer.length || a.attachments?.length), state = e.completionState ?? 'not_submitted'; return <article key={e.id} className="exam-card paper-card"><div className="paper-top"><span className="paper-label">{e.examType ?? '类型未设置'} · V{e.version}</span><span className={'completion ' + state}>{completionNames[state]}{e.submissionSource==='notion'?' · Notion':''}{local && !e.completed ? ' · 本机草稿' : ''}</span></div><h3>{e.title}</h3><p className="paper-course">{e.course ?? '课程未设置'}</p><p className="paper-topic">{[e.chapter, e.topic].filter(Boolean).join(' · ') || '章节／专题未设置'}</p><div className="paper-facts"><span>{e.date ?? '未安排日期'}</span><span>{e.difficulty ?? '难度未设置'}</span><span>{e.questionCount} 题</span><span>{e.totalPoints === null ? '满分未设置' : `${e.totalPoints} 分`}</span></div><div className="paper-actions">{e.notionResultId ? <><button className="primary" disabled={busy} onClick={()=>onResult(e.notionResultId!,'notion')}>查看 Notion 作答 →</button>{e.canAnswer&&<button disabled={busy} onClick={()=>onOpen(e.id,true)}>再次练习</button>}</> : e.lastSubmissionId ? <><button className="primary" disabled={busy} onClick={() => onResult(e.lastSubmissionId!)}>查看作答 →</button>{e.canAnswer && <button disabled={busy} onClick={() => onOpen(e.id, true)}>再次练习</button>}</> : <button className="primary" disabled={busy || !e.canAnswer} onClick={() => onOpen(e.id)}>{local ? '继续作答 →' : '开始练习 →'}</button>}{!e.canAnswer && <small>当前未发布，仅可回看已有作答</small>}</div></article>; })}</div>
 {next && <button className="load-more" onClick={loadMore} disabled={more}>{more ? '正在加载…' : '加载更多试卷'}</button>}</>;
}
