import {DS,Fault,key,type Env,type Exam} from './types';
import {Notion,belongs,value} from './notion';
const submitted=['已提交','待复核','已评分'];
const time=(s:unknown)=>typeof s==='string'&&Number.isFinite(Date.parse(s))?Date.parse(s):0;
export async function deactivateNotionAttempt(env:Env,id:string){const old=await env.DB.prepare('SELECT exam_id FROM notion_attempts WHERE record_id=?').bind(id).first<{exam_id:string}>();if(!old)return false;await env.DB.prepare('UPDATE notion_attempts SET active=0,updated_at=? WHERE record_id=?').bind(Date.now(),id).run();await refreshNotionAttempts(env,old.exam_id);return true;}
export async function syncNotionAttempt(env:Env,p:any){
 if(!belongs(p,DS.attempts)||p.archived||p.in_trash){await deactivateNotionAttempt(env,p.id);return;}
 const marker=value(p,'客户端提交ID'),owned=marker.match(/^([a-f0-9-]{36}):[a-f0-9-]{36}$/i);if(owned&&await env.DB.prepare("SELECT id FROM submissions WHERE owner='learner' AND client_id=?").bind(owned[1]).first()){await deactivateNotionAttempt(env,p.id);return;}
 const n=new Notion(env),schema=await n.api('/data_sources/'+DS.attempts);
 for(const [name,target] of [['对应题目',DS.questions],['所属试卷',DS.exams]])if(key(schema.properties?.[name]?.relation?.data_source_id??'')!==key(target))throw new Fault('notion_attempt_relation_schema',422);
 const exams=await n.relations(p,'所属试卷'),questions=await n.relations(p,'对应题目');
 if(exams.length!==1||questions.length!==1){await deactivateNotionAttempt(env,p.id);throw new Fault('notion_attempt_relations_required',422);}
 const old=await env.DB.prepare('SELECT exam_id,source_edited_at FROM notion_attempts WHERE record_id=?').bind(p.id).first<any>();if(old?.source_edited_at&&time(p.last_edited_time)<time(old.source_edited_at))return;
 const state=value(p,'作答状态'),active=submitted.includes(state)?1:0,version=p.properties['题目版本']?.number??null,hash=value(p,'题目快照哈希')||null;
 const date=p.properties['提交时间']?.date?.start;
 await env.DB.prepare(`INSERT INTO notion_attempts(record_id,owner,exam_id,question_id,state,source,title,question_version,question_hash,score,max,verdict,feedback,user_answer,thought,submitted_at,source_edited_at,active,updated_at)
 VALUES(?,'learner',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(record_id) DO UPDATE SET exam_id=excluded.exam_id,question_id=excluded.question_id,state=excluded.state,source=excluded.source,title=excluded.title,question_version=excluded.question_version,question_hash=excluded.question_hash,score=excluded.score,max=excluded.max,verdict=excluded.verdict,feedback=excluded.feedback,user_answer=excluded.user_answer,thought=excluded.thought,submitted_at=excluded.submitted_at,source_edited_at=excluded.source_edited_at,active=excluded.active,updated_at=excluded.updated_at`).bind(p.id,exams[0],questions[0],state,value(p,'来源'),value(p,'记录名'),version,hash,p.properties['得分']?.number??null,p.properties['满分']?.number??null,value(p,'判定')||null,value(p,'评分说明'),value(p,'文字答案')||value(p,'我的选项'),value(p,'我的思路'),time(date)||time(p.created_time),p.last_edited_time??null,active,Date.now()).run();
 if(old&&old.exam_id!==exams[0])await refreshNotionAttempts(env,old.exam_id);
 await refreshNotionAttempts(env,exams[0]);
}
// These are coverage records, not invented web submissions or reconstructed AI grades.
export async function refreshNotionAttempts(env:Env,examId:string){
 const versions=(await env.DB.prepare('SELECT version,data FROM exam_versions WHERE id=? ORDER BY version').bind(examId).all<{version:number;data:string}>()).results;
 if(!versions.length){await env.DB.prepare('DELETE FROM notion_attempt_results WHERE exam_id=?').bind(examId).run();return;}
 const records=(await env.DB.prepare("SELECT * FROM notion_attempts WHERE exam_id=? AND owner='learner' AND active=1 ORDER BY submitted_at DESC,COALESCE(source_edited_at,'') DESC,record_id DESC").bind(examId).all<any>()).results;
 const statements=[];
 for(const v of versions){const exam:Exam=JSON.parse(v.data),grades:any[]=[];
  for(const q of exam.questions){const r=records.find(r=>key(r.question_id)===key(q.id)&&(r.question_version===null||r.question_version===q.version)&&(r.question_hash===null||r.question_hash===q.hash));if(!r)continue;
   // Missing version/hash may establish submission in a single known snapshot,
   // but can never establish a trustworthy score or bind across multiple versions.
   if((r.question_version===null||r.question_hash===null)&&versions.length!==1)continue;
   const verified=r.question_version===q.version&&r.question_hash===q.hash&&r.max===q.points;
   const valid=verified&&r.state==='已评分'&&typeof r.score==='number'&&Number.isFinite(r.score)&&r.score>=0&&r.score<=q.points&&((r.verdict==='正确'&&r.score===q.points)||(r.verdict==='错误'&&r.score===0)||(r.verdict==='部分正确'&&r.score>0&&r.score<q.points));
   grades.push({questionId:q.id,questionTitle:q.title,score:valid?r.score:null,max:q.points,verdict:valid?r.verdict:r.state==='已提交'?'已提交':'待复核',userAnswer:r.user_answer,thought:r.thought,reviewExplanation:r.feedback,recordId:r.record_id,recordUrl:'https://www.notion.so/'+r.record_id.replaceAll('-',''),source:r.source,recordState:r.state,versionVerified:verified,gradeIssue:!verified?'版本或满分未能核对，只确认已提交。':r.state==='已评分'&&!valid?'评分字段不完整或不一致，暂不计入得分。':null,submittedAt:r.submitted_at});
  }
  const complete=exam.questions.length>0&&grades.length===exam.questions.length,pending=grades.filter(g=>g.score===null).length;
  const state=!grades.length?'not_submitted':!complete?'partially_submitted':pending===0?'completed':grades.some(g=>g.recordState!=='已提交')?'pending_review':'submitted';
  const timestamp=grades.length?Math.max(...grades.map(g=>g.submittedAt)):0;
  const result={id:examId,source:'notion',examId,examVersion:v.version,examTitle:exam.title,test:exam.test,createdAt:timestamp,score:grades.some(g=>g.score!==null)?grades.reduce((sum,g)=>sum+(g.score??0),0):null,max:exam.questions.reduce((sum,q)=>sum+q.points,0),pending,missing:exam.questions.length-grades.length,questionCount:exam.questions.length,covered:grades.length,completed:complete,completionState:state,grades};
  statements.push(env.DB.prepare('INSERT INTO notion_attempt_results(exam_id,exam_version,result,covered,completed,completion_state,submitted_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(exam_id,exam_version) DO UPDATE SET result=excluded.result,covered=excluded.covered,completed=excluded.completed,completion_state=excluded.completion_state,submitted_at=excluded.submitted_at,updated_at=excluded.updated_at').bind(examId,v.version,JSON.stringify(result),grades.length,complete?1:0,state,timestamp,Date.now()));
 }
 for(let i=0;i<statements.length;i+=20)await env.DB.batch(statements.slice(i,i+20));
}
export async function notionAttemptResult(env:Env,examId:string){const row=await env.DB.prepare('SELECT n.result,n.covered FROM notion_attempt_results n JOIN exam_versions v ON v.id=n.exam_id AND v.version=n.exam_version WHERE n.exam_id=? ORDER BY v.active DESC,n.exam_version DESC LIMIT 1').bind(examId).first<{result:string;covered:number}>();if(!row||!row.covered)throw new Fault('not_found',404);return JSON.parse(row.result);}
