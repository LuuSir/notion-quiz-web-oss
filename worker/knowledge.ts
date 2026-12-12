import {DS,Fault,type Env} from './types';
import {Notion,belongs,value} from './notion';
import {learningDate} from './exams';
const nullable=(p:any,k:string)=>value(p,k)||null;
export async function syncKnowledge(env:Env,p:any){
 if(!belongs(p,DS.knowledge))throw new Fault('outside_knowledge_source',403);
 const n=new Notion(env),prerequisites=p.properties['先修知识']?await n.relations(p,'先修知识'):[];
 await env.DB.prepare(`INSERT INTO knowledge_nodes(id,title,course,chapter,code,kind,review,concept,formula,source_url,source_location,course_order,prerequisites,active,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,course=excluded.course,chapter=excluded.chapter,code=excluded.code,kind=excluded.kind,review=excluded.review,concept=excluded.concept,formula=excluded.formula,source_url=excluded.source_url,source_location=excluded.source_location,course_order=excluded.course_order,prerequisites=excluded.prerequisites,active=excluded.active,updated_at=excluded.updated_at`).bind(p.id,value(p,'知识点'),nullable(p,'课程'),nullable(p,'章节'),nullable(p,'知识编号'),nullable(p,'节点类型'),nullable(p,'节点审核'),nullable(p,'核心概念'),nullable(p,'关键公式'),p.properties['来源讲义']?.url??null,nullable(p,'来源位置'),p.properties['课程顺序']?.number??null,JSON.stringify(prerequisites),p.archived||p.in_trash?0:1,Date.now()).run();
}
const priority=`EXISTS(SELECT 1 FROM exam_knowledge_points k JOIN exam_metadata m ON m.exam_id=k.exam_id JOIN exam_versions v ON v.id=m.exam_id AND v.active=1 WHERE k.knowledge_point_id=n.id AND m.date=? AND m.status IN ('可作答','已完成'))`;
function filters(input:any){const q=typeof input.q==='string'?input.q.trim():'',course=typeof input.course==='string'?input.course:'',page=Number(input.page??1);if(q.length>160||course.length>160||!Number.isSafeInteger(page)||page<1||page>10000)throw new Fault('invalid_query');return {q,course,page};}
export async function knowledgeCatalogue(env:Env,input:any={}){
 const {q,course,page}=filters(input),{today,timeZone,dayStartHour}=learningDate(env),where=['n.active=1'],args:any[]=[];
 if(q){where.push("(n.title LIKE ? ESCAPE '\\' OR n.chapter LIKE ? ESCAPE '\\' OR n.concept LIKE ? ESCAPE '\\' OR n.code LIKE ? ESCAPE '\\')");const pattern='%'+q.replace(/[\\%_]/g,'\\$&')+'%';args.push(pattern,pattern,pattern,pattern);}if(course){where.push('n.course=?');args.push(course);}
 const rows=await env.DB.prepare(`SELECT n.*,${priority} AS is_today FROM knowledge_nodes n WHERE ${where.join(' AND ')} ORDER BY is_today DESC,COALESCE(n.course_order,1000000),n.course,n.chapter,n.code,n.title,n.id LIMIT 31 OFFSET ?`).bind(today,...args,(page-1)*30).all<any>();
 const counts=await env.DB.prepare(`SELECT COUNT(*) total,COALESCE(SUM(${priority}),0) today_count FROM knowledge_nodes n WHERE n.active=1`).bind(today).first<any>();
 const courses=await env.DB.prepare("SELECT DISTINCT course FROM knowledge_nodes WHERE active=1 AND course IS NOT NULL ORDER BY course").all<{course:string}>();
 return {items:rows.results.slice(0,30).map(publicNode),nextPage:rows.results.length>30?page+1:null,page,q,course,courses:courses.results.map(x=>x.course),today,timeZone,dayStartHour,total:counts?.total??0,todayCount:counts?.today_count??0};
}
function publicNode(n:any){return {id:n.id,title:n.title,course:n.course,chapter:n.chapter,code:n.code,kind:n.kind,review:n.review,concept:n.concept,formula:n.formula,sourceUrl:n.source_url,sourceLocation:n.source_location,today:!!n.is_today,prerequisites:JSON.parse(n.prerequisites)};}
