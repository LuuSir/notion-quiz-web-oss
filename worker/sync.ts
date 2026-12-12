import {DS,Fault,key,type Env,type Exam} from './types';
import {Notion,NotionError,belongs,value,question,text,sel,rel,chunks} from './notion';
import {validateQuestion} from './grading';
import {digest} from './security';
import {writeKnowledgeComment} from './knowledge-comments';
import {deactivateNotionAttempt,refreshNotionAttempts} from './notion-attempts';
import {syncReview} from './reviews';
import {syncKnowledge} from './knowledge';
import {commentImages,imageBlock} from './images';
import {contentDigest,readMetadata,storeMetadata} from './exams';
export async function task(env:Env,id:string,kind:string,payload:unknown){await env.DB.prepare("INSERT OR IGNORE INTO tasks(id,kind,payload,updated_at) VALUES(?,?,?,?)").bind(id,kind,JSON.stringify(payload),Date.now()).run();}
export async function pageTasks(env:Env,pages:{id:string}[],prefix:string,kind='publish'){
 // Bounded statements keep catch-up below D1's per-invocation query limit.
 for(let i=0;i<pages.length;i+=20){const batch=pages.slice(i,i+20);await env.DB.prepare('INSERT OR IGNORE INTO tasks(id,kind,payload,updated_at) VALUES '+batch.map(()=>'(?,?,?,?)').join(',')).bind(...batch.flatMap(p=>[prefix+p.id,kind,JSON.stringify({id:p.id}),Date.now()])).run();}
}
export async function publish(env:Env,id:string){
 const n=new Notion(env);let p:any;try{p=await n.page(id);}catch(error){if(error instanceof NotionError&&error.status===404&&await deactivateNotionAttempt(env,id))return;if(error instanceof NotionError&&error.status===404&&await env.DB.prepare('SELECT id FROM knowledge_nodes WHERE id=?').bind(id).first()){await env.DB.prepare('UPDATE knowledge_nodes SET active=0,updated_at=? WHERE id=?').bind(Date.now(),id).run();return;}throw error;}
 if(belongs(p,DS.attempts)){await syncReview(env,p);return;}
 if(belongs(p,DS.knowledge)){await syncKnowledge(env,p);return;}
 if(belongs(p,DS.questions)){
  const state=value(p,'出题状态');
  if(p.archived||p.in_trash||!['题目已出好','已发布'].includes(state)){
   const exams=await env.DB.prepare('SELECT id,version,data FROM exam_versions WHERE active=1').all<any>();for(const e of exams.results)if((JSON.parse(e.data) as Exam).questions.some(q=>key(q.id)===key(p.id)))await env.DB.prepare('UPDATE exam_versions SET active=0 WHERE id=? AND version=?').bind(e.id,e.version).run();return;
  }
  // Fetch body for completeness/permission checks, but never publish it to a client: it may contain solutions.
  await n.blocks(p.id);
  const q=validateQuestion(question(p));
  const canonical={...q,version:0,hash:''};q.hash=await digest(JSON.stringify(canonical));
  const existing=await env.DB.prepare('SELECT version,data FROM question_versions WHERE id=? AND hash=?').bind(q.id,q.hash).first<any>();
  if(existing)q.version=existing.version;
  else{const latest=await env.DB.prepare('SELECT MAX(version) version FROM question_versions WHERE id=?').bind(q.id).first<{version:number|null}>();q.version=Math.max(q.version,(latest?.version??0)+1);await env.DB.prepare('INSERT INTO question_versions(id,version,hash,data,created_at) VALUES(?,?,?,?,?)').bind(q.id,q.version,q.hash,JSON.stringify(q),Date.now()).run();}
  if(!existing||state!=='已发布'||value(p,'内容哈希')!==q.hash||value(p,'Worker同步')!=='已同步')await n.patch(q.id,{'出题状态':sel('已发布'),'Worker同步':sel('已同步'),'发布版本':{number:q.version},'内容哈希':text(q.hash),'最近同步':{date:{start:new Date().toISOString()}}});
  // Rebuild only sessions in this data source; immutable previous exam versions remain.
  const exams=await n.query(DS.exams,{property:'试题列表',relation:{contains:q.id}});for(const e of exams){const current=await env.DB.prepare('SELECT version,data,active FROM exam_versions WHERE id=? ORDER BY version DESC LIMIT 1').bind(e.id).first<any>();if(current?.active&&JSON.parse(current.data).questions.some((x:any)=>x.id===q.id&&x.version===q.version&&x.hash===q.hash))continue;await task(env,'rebuild:'+e.id+':'+q.hash+':'+(current?.version??0),'publish',{id:e.id});}
 }else if(belongs(p,DS.exams)){
  const isTest=key(p.id)===key(env.TEST_EXAM_ID),state=value(p,'试卷状态');
  const ids=await n.relations(p,'试题列表');
  const metadata=await readMetadata(n,p,ids.length,env);
  if(p.archived||p.in_trash||state==='已归档'||(!['可作答','已完成'].includes(state)&&!(isTest&&state==='准备中'))){await env.DB.prepare('UPDATE exam_versions SET active=0 WHERE id=?').bind(p.id).run();await storeMetadata(env,p.id,metadata);return;}
  if(!ids.length||ids.length>100||new Set(ids).size!==ids.length)throw new Fault('invalid_exam_questions',422);
  const questions=[];for(const qid of ids){const live=await n.page(qid);if(!belongs(live,DS.questions)||live.archived||live.in_trash||!['题目已出好','已发布'].includes(value(live,'出题状态')))throw new Fault('exam_has_unpublishable_question',422);await publish(env,qid);const row=await env.DB.prepare('SELECT data FROM question_versions WHERE id=? ORDER BY version DESC LIMIT 1').bind(live.id).first<{data:string}>();if(!row)throw new Fault('question_snapshot_missing',422);questions.push(JSON.parse(row.data));}
  const contentHash=await contentDigest({questions});
  const old=await env.DB.prepare('SELECT version,hash,content_hash,data FROM exam_versions WHERE id=? ORDER BY version DESC LIMIT 1').bind(p.id).first<any>();
  const unchanged=!!old&&(old.content_hash??await contentDigest(JSON.parse(old.data)))===contentHash;
  const version=unchanged?old.version:Math.max(value(p,'试卷版本')||1,(old?.version??0)+1);
  // Keep legacy hashes, snapshot JSON and draft keys unchanged on metadata edits.
  const hash=unchanged?old.hash:contentHash;
  const exam:Exam={id:p.id,version,hash,title:value(p,'试卷名称'),questions,test:isTest};
  await env.DB.batch([env.DB.prepare('UPDATE exam_versions SET active=0 WHERE id=?').bind(p.id),env.DB.prepare('INSERT INTO exam_versions(id,version,hash,title,data,active,created_at,content_hash) VALUES(?,?,?,?,?,1,?,?) ON CONFLICT(id,version) DO UPDATE SET active=1,content_hash=excluded.content_hash').bind(p.id,version,hash,exam.title,JSON.stringify(exam),Date.now(),contentHash)]);
  metadata.status=state==='已完成'?'已完成':'可作答';
  await storeMetadata(env,p.id,metadata);
  await refreshNotionAttempts(env,p.id);
  if(!unchanged||value(p,'Worker同步')!=='已同步'||state==='准备中')await n.patch(p.id,{'试卷版本':{number:version},'Worker同步':sel('已同步'),'试卷状态':sel(metadata.status)});
 }else await deactivateNotionAttempt(env,p.id);
}
export async function backfillMetadata(env:Env,id:string){const n=new Notion(env),p=await n.page(id);if(!belongs(p,DS.exams))throw new Fault('outside_exam_source',403);const ids=await n.relations(p,'试题列表');await storeMetadata(env,p.id,await readMetadata(n,p,ids.length,env));const versions=await env.DB.prepare('SELECT version,data FROM exam_versions WHERE id=? AND content_hash IS NULL').bind(id).all<any>();const updates=[];for(const v of versions.results)updates.push(env.DB.prepare('UPDATE exam_versions SET content_hash=? WHERE id=? AND version=?').bind(await contentDigest(JSON.parse(v.data)),id,v.version));if(updates.length)await env.DB.batch(updates);if(p.archived||p.in_trash||!['可作答','已完成'].includes(value(p,'试卷状态')))await env.DB.prepare('UPDATE exam_versions SET active=0 WHERE id=?').bind(id).run();}
export async function writeback(env:Env,t:any){
 const n=new Notion(env),d=JSON.parse(t.payload),{q,a,g,examTitle,examId,createdAt,marker,test}=d;
 const photos=a?await commentImages(env,a):[];
 const matches=await n.query(DS.attempts,{property:'客户端提交ID',rich_text:{equals:marker}});
 if(matches.length>1)throw new Fault('duplicate_notion_records_manual_review',409);
 let recordId=t.record_id??matches[0]?.id;
 if(recordId&&matches[0]&&(!belongs(matches[0],DS.attempts)||(await n.relations(matches[0],'对应题目')).every((id:string)=>key(id)!==key(q.id))))throw new Fault('record_relation_mismatch',409);
 if(!recordId){
  if(t.phase==='record_posting')throw new Fault('record_outcome_unknown',409);
  await phase(env,t.id,'record_posting');
  const properties:any={'记录名':{title:chunks((test?'【联调测试】':'')+examTitle+' / '+q.title)},'对应题目':rel(q.id),'所属试卷':rel(examId),'文字答案':text(Array.isArray(a.answer)?a.answer.join(','):a.answer),'我的思路':text(a.thought),'作答状态':sel(g.score===null?'待复核':'已评分'),'判定':sel(g.verdict),'得分':{number:g.score},'满分':{number:q.points},'题目版本':{number:q.version},'题目快照哈希':text(q.hash),'客户端提交ID':text(marker),'提交时间':{date:{start:new Date(createdAt).toISOString()}},'评分说明':text((test?'联调测试，不计正式成绩。\n':'')+g.explanation),'评论同步':sel('待同步'),'来源':sel('手机网页')};
  if(a.confidence)properties['自评把握']=sel(a.confidence);
  if(q.kind==='single'&&a.answer)properties['我的选项']=sel(a.answer);
  const page=await n.api('/pages','POST',{parent:{type:'data_source_id',data_source_id:DS.attempts},properties,...(photos.length?{children:photos.map(photo=>imageBlock(photo.notion_file_id,'作答照片'))}:{})});recordId=page.id;
  await env.DB.prepare("UPDATE tasks SET record_id=?,phase='record_done',updated_at=? WHERE id=?").bind(recordId,Date.now(),t.id).run();
 }
 const prefix='[quiz:'+marker+']';
 const comments=await n.comments(q.id);const matched=comments.filter(c=>c.rich_text.map((r:any)=>r.plain_text??r.text?.content??'').join('').endsWith(prefix));
 if(matched.length>1)throw new Fault('duplicate_comments_manual_review',409);
 let commentId=t.comment_id??matched[0]?.id;
 if(!commentId){
  if(t.phase==='comment_posting')throw new Fault('comment_outcome_unknown',409);
  await phase(env,t.id,'comment_posting');
  const comment=(test?'【联调测试】':'')+'【'+examTitle+' / '+new Date(createdAt).toISOString()+'】\n我的答案：'+(Array.isArray(a.answer)?a.answer.join(','):a.answer||(photos.length?'（见作答照片）':'（未作答）'))+'\n我的思路：'+(a.thought||'（未填写）')+'\n评分结果：'+g.verdict+'，'+(g.score??'待复核')+'/'+q.points+'\n关联作答记录：https://www.notion.so/'+recordId.replaceAll('-','')+'\n'+prefix;
  const c=await n.api('/comments','POST',{parent:{page_id:q.id},rich_text:chunks(comment),...(photos.length?{attachments:photos.map(photo=>({type:'file_upload',file_upload_id:photo.notion_file_id}))}:{})});commentId=c.id;
  await env.DB.prepare("UPDATE tasks SET comment_id=?,phase='comment_done',updated_at=? WHERE id=?").bind(commentId,Date.now(),t.id).run();
 }
 await n.patch(recordId,{'评论同步':sel('已同步'),'评论ID':text(commentId)});
 await env.DB.prepare("UPDATE tasks SET state='done',phase='done',error=NULL,record_id=?,comment_id=?,updated_at=? WHERE id=?").bind(recordId,commentId,Date.now(),t.id).run();
}
async function phase(env:Env,id:string,p:string){await env.DB.prepare('UPDATE tasks SET phase=?,updated_at=? WHERE id=?').bind(p,Date.now(),id).run();}
export async function runTask(env:Env,t:any){
 try{if(t.kind==='publish'||t.kind==='metadata'||t.kind==='knowledge-comment'){if(t.kind==='knowledge-comment')await writeKnowledgeComment(env,t);else if(t.kind==='metadata')await backfillMetadata(env,JSON.parse(t.payload).id);else await publish(env,JSON.parse(t.payload).id);await env.DB.prepare("UPDATE tasks SET state='done',error=NULL,updated_at=? WHERE id=?").bind(Date.now(),t.id).run();await env.DB.prepare("UPDATE events SET status='done',error=NULL WHERE id=?").bind(t.id.replace('event:','')).run();}else await writeback(env,t);}
 catch(err){const latest=await env.DB.prepare('SELECT phase FROM tasks WHERE id=?').bind(t.id).first<{phase:string}>();const uncertain=['record_posting','comment_posting'].includes(latest!.phase);const safe=err instanceof NotionError&&err.status>=400&&err.status<500;const needsReview=err instanceof Fault&&err.status===409;
  await env.DB.prepare('UPDATE tasks SET state=?,phase=?,attempts=attempts+1,available_at=?,error=?,updated_at=? WHERE id=?').bind(needsReview?'needs_review':'retry',uncertain&&safe?(latest!.phase==='record_posting'?'start':'record_done'):latest!.phase,Date.now()+Math.min(3600000,15000*2**Math.min(t.attempts,8)),err instanceof Fault||err instanceof NotionError?err.message:'sync_internal_error',Date.now(),t.id).run();
  if(t.kind==='knowledge-comment')await env.DB.prepare('UPDATE knowledge_comments SET status=?,error=?,updated_at=? WHERE id=?').bind(needsReview?'needs_review':'retry',err instanceof Fault||err instanceof NotionError?err.message:'sync_internal_error',Date.now(),JSON.parse(t.payload).id).run();
  await env.DB.prepare("UPDATE events SET status='retry',error=? WHERE id=?").bind(err instanceof Fault||err instanceof NotionError?err.message:'sync_internal_error',t.id.replace('event:','')).run();
 }
}
