import {DS,Fault,key,type Env} from './types';
import {Notion,belongs,value} from './notion';
import {syncNotionAttempt} from './notion-attempts';
import {digest} from './security';

// Review records amend grades, never the original submitted answers or the
// immutable question/exam snapshots that established the scoring basis.
export async function syncReview(env:Env,p:any){
 if(!belongs(p,DS.attempts))return;
 const jobs=await env.DB.prepare("SELECT id,payload FROM tasks WHERE kind='write' AND record_id=? LIMIT 2").bind(p.id).all<{id:string;payload:string}>();
 if(!jobs.results.length){await syncNotionAttempt(env,p);return;}
 if(p.archived||p.in_trash)return;
 if(jobs.results.length!==1)throw new Fault('review_record_not_unique',409);
 const job=jobs.results[0],match=job.id.match(/^write:([a-f0-9-]{36}):([a-f0-9-]{36})$/i);
 if(!match)throw new Fault('review_invalid_task',409);
 const row=await env.DB.prepare("SELECT id,exam_id,client_id,result FROM submissions WHERE id=? AND owner='learner'").bind(match[1]).first<any>();
 if(!row)throw new Fault('review_submission_missing',409);
 const original=JSON.parse(row.result),d=JSON.parse(job.payload),q=d.q,grade=original.grades.find((g:any)=>g.questionId===q.id);
 if(!grade||key(q.id)!==key(match[2])||grade.max!==q.points)throw new Fault('review_snapshot_mismatch',409);
 const n=new Notion(env),questions=await n.relations(p,'对应题目'),exams=await n.relations(p,'所属试卷');
 if(questions.length!==1||key(questions[0])!==key(q.id)||exams.length!==1||key(exams[0])!==key(row.exam_id)||value(p,'客户端提交ID')!==row.client_id+':'+q.id||value(p,'题目版本')!==q.version||value(p,'题目快照哈希')!==q.hash||value(p,'满分')!==grade.max)throw new Fault('review_identity_mismatch',409);
 const state=value(p,'作答状态'),score=p.properties['得分']?.number??null,verdict=value(p,'判定'),explanation=value(p,'评分说明');
 if(!['已评分','待复核'].includes(state))return;
 if(state==='已评分'){
  if(typeof score!=='number'||!Number.isFinite(score)||score<0||score>grade.max||!['正确','部分正确','错误'].includes(verdict))throw new Fault('review_invalid_grade',422);
  if((verdict==='正确'&&score!==grade.max)||(verdict==='错误'&&score!==0)||(verdict==='部分正确'&&(score<=0||score>=grade.max)))throw new Fault('review_inconsistent_grade',422);
 }else if(score!==null||verdict!=='待复核')throw new Fault('review_incomplete_pending',422);
 const previous=await env.DB.prepare('SELECT source_hash,source_edited_at FROM submission_reviews WHERE submission_id=? AND question_id=?').bind(row.id,q.id).first<{source_hash:string;source_edited_at:string|null}>();
 if(previous?.source_edited_at&&p.last_edited_time&&Date.parse(p.last_edited_time)<Date.parse(previous.source_edited_at)){await refreshReviewResult(env,row.id);return;}
 const automaticExplanation=(d.test?'联调测试，不计正式成绩。\n':'')+d.g.explanation;
 if(!previous&&score===grade.score&&verdict===grade.verdict&&explanation===automaticExplanation)return;
 const review={score,verdict,explanation},hash=await digest(JSON.stringify(review));
 if(previous?.source_hash===hash){await refreshReviewResult(env,row.id);return;}
 const now=Date.now(),audit=crypto.randomUUID();
 await env.DB.batch([
  env.DB.prepare(`INSERT INTO submission_reviews(submission_id,question_id,notion_record_id,source_hash,score,verdict,explanation,source_edited_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(submission_id,question_id) DO UPDATE SET source_hash=excluded.source_hash,score=excluded.score,verdict=excluded.verdict,explanation=excluded.explanation,source_edited_at=excluded.source_edited_at,updated_at=excluded.updated_at`).bind(row.id,q.id,p.id,hash,score,verdict,explanation,p.last_edited_time??null,now),
  env.DB.prepare('INSERT INTO submission_review_audit(id,submission_id,question_id,notion_record_id,review,received_at) VALUES(?,?,?,?,?,?)').bind(audit,row.id,q.id,p.id,JSON.stringify(review),now),
 ]);
 await refreshReviewResult(env,row.id);
}
export async function refreshReviewResult(env:Env,submissionId:string){
 const row=await env.DB.prepare('SELECT result FROM submissions WHERE id=?').bind(submissionId).first<{result:string}>();if(!row)throw new Fault('not_found',404);
 const result=JSON.parse(row.result),reviews=(await env.DB.prepare('SELECT question_id,score,verdict,explanation,updated_at FROM submission_reviews WHERE submission_id=?').bind(submissionId).all<any>()).results;
 for(const g of result.grades){const r=reviews.find(r=>r.question_id===g.questionId);if(r)Object.assign(g,{score:r.score,verdict:r.verdict,reviewExplanation:r.explanation,reviewedAt:r.updated_at,reviewed:r.score!==null});}
 result.score=result.grades.reduce((sum:number,g:any)=>sum+(g.score??0),0);result.pending=result.grades.filter((g:any)=>g.score===null).length;
 result.reviewedAt=reviews.length?Math.max(...reviews.map(r=>r.updated_at)):null;
 await env.DB.prepare('INSERT INTO submission_review_results(submission_id,result,updated_at) VALUES(?,?,?) ON CONFLICT(submission_id) DO UPDATE SET result=excluded.result,updated_at=excluded.updated_at').bind(submissionId,JSON.stringify(result),Date.now()).run();
}
