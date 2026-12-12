import {DS,Fault,json,type Env,type Exam} from './types';
import {admin,body,parse,origin,rate,equal,session,cookie,mac,digest,verify} from './security';
import {submitSchema,gradeExam,publicExam} from './grading';
import {Notion,NotionError} from './notion';
import {runTask,pageTasks} from './sync';
import {queueKnowledgeComment,recentKnowledgeComments,knowledgeCommentStatus,knowledgeNodeInfo} from './knowledge-comments';
import {listExams,examFilters,currentMetadata,learningDate} from './exams';
import {uploadImage,listImages,imageContent,deleteImage,validateImages,claimImages,MAX_IMAGE_BYTES,recoverImages} from './images';
import {notionAttemptResult} from './notion-attempts';
const supported=['page.created','page.properties_updated','page.content_updated','page.deleted','page.undeleted'];
async function setting(e:Env,k:string){return (await e.DB.prepare('SELECT value FROM settings WHERE key=?').bind(k).first<{value:string}>())?.value;}
async function put(e:Env,k:string,v:string){await e.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k,v).run();}
async function crypt(s:string,secret:string,decrypt=false){const k=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret)),'AES-GCM',false,['encrypt','decrypt']);if(decrypt){const b=Uint8Array.from(atob(s),c=>c.charCodeAt(0));return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12)},k,b.slice(12)));}const iv=crypto.getRandomValues(new Uint8Array(12)),data=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},k,new TextEncoder().encode(s)));return btoa(String.fromCharCode(...iv,...data));}
function coordinator(e:Env){return e.COORDINATOR.get(e.COORDINATOR.idFromName('quiz-v1'));}
async function route(req:Request,e:Env,ctx:ExecutionContext):Promise<Response>{
 const u=new URL(req.url),p=u.pathname;
 if(p==='/api/health')return json({ok:true,configured:!!(e.APP_PASSWORD&&e.SESSION_SECRET&&(e.NOTION_TOKEN||e.notion))});
 if(p==='/api/webhooks/notion'){
  if(req.method!=='POST')return json({error:'method_not_allowed'},405);
  const raw=await body(req),signature=req.headers.get('X-Notion-Signature');
  // Notion can sign the first verification request too. Classify its payload
  // before requiring the signing secret that this request is meant to deliver.
  // Only the administrator-opened nonce window can stage a bootstrap token;
  // normal events still require the configured secret and raw-body verification.
  const candidate=parse(raw);
  if(typeof candidate?.verification_token==='string'){const nonce=u.searchParams.get('setup');if(e.NOTION_VERIFICATION_TOKEN||!e.SESSION_SECRET||!nonce||Number(await setting(e,'bootstrap_until'))<Date.now()||await digest(nonce)!==await setting(e,'bootstrap_hash'))throw new Fault('bootstrap_closed',403);if(!candidate.verification_token.length||candidate.verification_token.length>2000)throw new Fault('invalid_token');await put(e,'verification_pending',await crypt(candidate.verification_token,e.SESSION_SECRET));return json({received:true});}
  if(!signature)throw new Fault('signature_required',401);
  if(!e.NOTION_VERIFICATION_TOKEN)throw new Fault('verification_secret_required',503);
  if(!await verify(e.NOTION_VERIFICATION_TOKEN,raw,signature.replace(/^sha256=/,'')))throw new Fault('invalid_signature',401);
  const b=parse(raw);if(!b||typeof b!=='object'||Array.isArray(b))throw new Fault('invalid_event');const workspace=e.NOTION_WORKSPACE_ID??await setting(e,'workspace'),subscription=e.NOTION_SUBSCRIPTION_ID??await setting(e,'subscription');
  if(!workspace||!subscription){if(typeof b.workspace_id==='string'&&typeof b.subscription_id==='string'&&b.workspace_id.length<=100&&b.subscription_id.length<=100&&typeof b.id==='string'&&typeof b.entity?.id==='string')await put(e,'observed_webhook_source',JSON.stringify({workspace_id:b.workspace_id,subscription_id:b.subscription_id,event_id:b.id,entity_id:b.entity.id,type:b.type,observed_at:new Date().toISOString()}));throw new Fault('webhook_scope_required',503);}
  if(b.workspace_id!==workspace||b.subscription_id!==subscription)throw new Fault('wrong_subscription',403);
  // Validate the shared envelope independently of the business event allowlist.
  // A valid signed event that this app does not use must be acknowledged, or
  // Notion retries it and can eventually pause the entire subscription.
  const bounded=(value:unknown,max:number)=>typeof value==='string'&&value.length>0&&value.length<=max;
  if(!b||!bounded(b.id,100)||!bounded(b.type,120)||!b.entity||!bounded(b.entity.type,80)||!bounded(b.entity.id,100)||!bounded(b.timestamp,80)||!Number.isFinite(Date.parse(b.timestamp)))throw new Fault('invalid_event');
  if(!supported.includes(b.type)||b.entity.type!=='page'){
   await e.DB.prepare("INSERT OR IGNORE INTO events(id,type,entity_id,timestamp,received_at,status,error) VALUES(?,?,?,?,?,'ignored',?)").bind(b.id,b.type,b.entity.id,b.timestamp,Date.now(),'unused_event:'+b.entity.type).run();
   console.info(JSON.stringify({category:'notion_webhook',outcome:'ignored',event_id:b.id,event_type:b.type,entity_type:b.entity.type}));
   return json({received:true,ignored:true});
  }
  // Atomic reception + persistent job: an accepted event can never lose its job after a crash.
  await e.DB.batch([e.DB.prepare("INSERT OR IGNORE INTO events(id,type,entity_id,timestamp,received_at,status) VALUES(?,?,?,?,?,'queued')").bind(b.id,b.type,b.entity.id,b.timestamp,Date.now()),e.DB.prepare("INSERT OR IGNORE INTO tasks(id,kind,payload,updated_at) VALUES(?,'publish',?,?)").bind('event:'+b.id,JSON.stringify({id:b.entity.id}),Date.now())]);
  ctx.waitUntil(coordinator(e).fetch('https://internal/wake',{method:'POST'}));return json({received:true});
 }
 if(p==='/api/login'&&req.method==='POST'){
  origin(req);await rate(e,'login:'+await digest(req.headers.get('CF-Connecting-IP')??'local'),8);const b=parse(await body(req,2048));if(!e.APP_PASSWORD||!e.SESSION_SECRET)throw new Fault('setup_required',503);if(typeof b.password!=='string'||!await equal(b.password,e.APP_PASSWORD))throw new Fault('invalid_login',401);
  const id=crypto.randomUUID(),exp=Date.now()+7*86400000;await e.DB.prepare('INSERT INTO sessions(id,expires) VALUES(?,?)').bind(id,exp).run();return new Response(JSON.stringify({ok:true}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Set-Cookie':cookie(id+'.'+exp+'.'+await mac(e.SESSION_SECRET,id+'.'+exp),7*86400)}});
 }
 if(p.startsWith('/api/admin/')){
  await admin(req,e);
  if(p==='/api/admin/images-recover'&&req.method==='POST')return coordinator(e).fetch('https://internal/images-recover',{method:'POST',body:JSON.stringify(parse(await body(req,4096)))});
  if(p==='/api/admin/bootstrap'&&req.method==='POST'){const nonce=crypto.randomUUID();await put(e,'bootstrap_hash',await digest(nonce));await put(e,'bootstrap_until',String(Date.now()+600000));return json({delivery_url:u.origin+'/api/webhooks/notion?setup='+nonce});}
  if(p==='/api/admin/bootstrap'&&req.method==='GET'){const token=await setting(e,'verification_pending');return json({verification_token:token?await crypt(token,e.SESSION_SECRET!,true):null});}
  if(p==='/api/admin/bootstrap/close'&&req.method==='POST'){await e.DB.prepare("DELETE FROM settings WHERE key LIKE 'bootstrap_%' OR key='verification_pending'").run();return json({closed:true});}
  if(p==='/api/admin/webhook-scope'&&req.method==='POST'){const b=parse(await body(req,2048));if(typeof b.workspace_id!=='string'||typeof b.subscription_id!=='string'||b.workspace_id.length>100||b.subscription_id.length>100)throw new Fault('invalid_scope');await put(e,'workspace',b.workspace_id);await put(e,'subscription',b.subscription_id);return json({saved:true});}
  if(p==='/api/admin/sync'&&req.method==='POST'){const raw=req.body?await body(req,2048):undefined;const b=raw?.byteLength?parse(raw):{};return coordinator(e).fetch('https://internal/init',{method:'POST',body:JSON.stringify(b)});}
  if(p==='/api/admin/reviews-sync'&&req.method==='POST')return coordinator(e).fetch('https://internal/reviews-sync',{method:'POST'});
  if(p==='/api/admin/questions-sync'&&req.method==='POST')return coordinator(e).fetch('https://internal/questions-sync',{method:'POST'});
  if(p==='/api/admin/knowledge-sync'&&req.method==='POST')return coordinator(e).fetch('https://internal/knowledge-sync',{method:'POST'});
  if(p==='/api/admin/metadata-backfill'&&req.method==='POST')return coordinator(e).fetch('https://internal/metadata-backfill',{method:'POST'});
  if(p==='/api/admin/retry'&&req.method==='POST'){const b=parse(await body(req,2048));return coordinator(e).fetch('https://internal/retry',{method:'POST',body:JSON.stringify(b)});}
  if(p==='/api/admin/sync-status'&&req.method==='GET')return json({observed_webhook_source:JSON.parse(await setting(e,'observed_webhook_source')??'null'),tasks:(await e.DB.prepare('SELECT id,kind,state,phase,record_id,comment_id,attempts,error,updated_at FROM tasks ORDER BY updated_at DESC LIMIT 100').all()).results,events:(await e.DB.prepare('SELECT * FROM events ORDER BY received_at DESC LIMIT 30').all()).results});
  if(p==='/api/admin/schema'&&req.method==='GET')return json(await new Notion(e).schema());
  throw new Fault('not_found',404);
 }
 await session(req,e);
 if(req.method!=='GET'&&req.method!=='HEAD')origin(req);
 if(p==='/api/logout'&&req.method==='POST'){const id=await session(req,e);await e.DB.prepare('DELETE FROM sessions WHERE id=?').bind(id).run();return new Response('{}',{headers:{'Content-Type':'application/json','Set-Cookie':cookie('',0)}});}
 if(p==='/api/me')return json({authenticated:true});
 const knowledge=p.match(/^\/api\/knowledge\/([a-f0-9-]{36})(?:\/comments(?:\/([a-f0-9-]{36}))?)?$/i);
 if(knowledge){if(req.method==='GET'){if(knowledge[2])return knowledgeCommentStatus(e,knowledge[1],knowledge[2]);if(p.endsWith('/comments'))return recentKnowledgeComments(e,knowledge[1]);return json(await knowledgeNodeInfo(e,knowledge[1]));}if(req.method==='POST'&&p.endsWith('/comments')){await rate(e,'knowledge-comments',10);const b=parse(await body(req,36000));return coordinator(e).fetch('https://internal/knowledge-comment/'+knowledge[1],{method:'POST',body:JSON.stringify(b)});}}
 if(p==='/api/uploads'&&req.method==='GET')return listImages(e,req);
 const image=p.match(/^\/api\/uploads\/([a-f0-9-]{36})(\/content)?$/i);
 if(image&&image[2]&&req.method==='GET')return imageContent(e,image[1]);
 if(image&&!image[2]&&req.method==='PUT'){await rate(e,'image-upload',8);const raw=await body(req,MAX_IMAGE_BYTES);return coordinator(e).fetch('https://internal/image-upload/'+image[1]+u.search,{method:'POST',headers:{'Content-Type':req.headers.get('Content-Type')??''},body:raw});}
 if(image&&!image[2]&&req.method==='DELETE')return coordinator(e).fetch('https://internal/image-delete/'+image[1],{method:'POST'});
 if(p==='/api/exams'&&req.method==='GET')return json(await listExams(e,u.searchParams));
 if(p==='/api/exams/filters'&&req.method==='GET')return json(await examFilters(e));
 const exam=p.match(/^\/api\/exams\/([a-f0-9-]{36})$/i);
 if(exam&&req.method==='GET'){const r=await e.DB.prepare('SELECT data,content_hash FROM exam_versions WHERE id=? AND active=1').bind(exam[1]).first<{data:string;content_hash:string|null}>();if(!r)throw new Fault('exam_not_available',404);return json({...publicExam(JSON.parse(r.data)),...await currentMetadata(e,exam[1]),contentHash:r.content_hash,timeZone:learningDate(e).timeZone});}
 const submit=p.match(/^\/api\/exams\/([a-f0-9-]{36})\/submit$/i);
 if(submit&&req.method==='POST'){await rate(e,'submissions',10);const b=submitSchema.parse(parse(await body(req)));return coordinator(e).fetch('https://internal/submit/'+submit[1],{method:'POST',body:JSON.stringify(b)});}
 const notionResult=p.match(/^\/api\/notion-attempts\/([a-f0-9-]{36})(\/sync)?$/i);
 if(notionResult){if(!notionResult[2]&&req.method==='GET')return json(await notionAttemptResult(e,notionResult[1]));if(notionResult[2]&&req.method==='POST'){await notionAttemptResult(e,notionResult[1]);await rate(e,'review-refresh:learner',3);return coordinator(e).fetch('https://internal/notion-attempts-sync',{method:'POST',body:JSON.stringify({exam_id:notionResult[1]})});}}
 const reviewRefresh=p.match(/^\/api\/attempts\/([a-f0-9-]{36})\/reviews-sync$/i);
 if(reviewRefresh&&req.method==='POST'){if(!await e.DB.prepare('SELECT id FROM submissions WHERE id=? AND owner=?').bind(reviewRefresh[1],'learner').first())throw new Fault('not_found',404);await rate(e,'review-refresh:learner',3);return coordinator(e).fetch('https://internal/reviews-sync',{method:'POST',body:JSON.stringify({submission_id:reviewRefresh[1]})});}
 const attempt=p.match(/^\/api\/attempts\/([a-f0-9-]{36})$/i);
 if(attempt&&req.method==='GET'){const r=await e.DB.prepare('SELECT s.id,COALESCE(r.result,s.result) result FROM submissions s LEFT JOIN submission_review_results r ON r.submission_id=s.id WHERE s.id=? AND s.owner=?').bind(attempt[1],'learner').first<any>();if(!r)throw new Fault('not_found',404);return json({...JSON.parse(r.result),sync:(await e.DB.prepare('SELECT state,error,record_id,comment_id FROM tasks WHERE id LIKE ?').bind('write:'+r.id+':%').all()).results});}
 throw new Fault('not_found',404);
}
export default {
 async fetch(req:Request,e:Env,ctx:ExecutionContext){let r:Response;try{r=new URL(req.url).pathname.startsWith('/api/')?await route(req,e,ctx):await e.ASSETS.fetch(req);}catch(err){r=json({error:err instanceof Fault?err.code:err instanceof NotionError?err.code:err instanceof Error&&err.name==='ZodError'?'invalid_input':'internal_error'},err instanceof Fault?err.status:err instanceof NotionError?503:err instanceof Error&&err.name==='ZodError'?400:500);}const headers=new Headers(r.headers);headers.set('X-Content-Type-Options','nosniff');headers.set('Referrer-Policy','same-origin');headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");return new Response(r.body,{status:r.status,headers});},
};
export class SyncCoordinator {
 private tail:Promise<unknown>=Promise.resolve();
 constructor(private state:DurableObjectState,private e:Env){}
 private serial<T>(fn:()=>Promise<T>):Promise<T>{const p=this.tail.then(fn);this.tail=p.catch(()=>{});return p;}
 async fetch(req:Request){return this.serial(async()=>{try{return await this.handle(req);}catch(err){return json({error:err instanceof Fault||err instanceof NotionError?err.message:err instanceof Error&&err.name==='ZodError'?'invalid_input':'sync_error'},err instanceof Fault?err.status:err instanceof Error&&err.name==='ZodError'?400:503);}});}
 private async handle(req:Request){const path=new URL(req.url).pathname;
  if(path.startsWith('/knowledge-comment/')){const r=await queueKnowledgeComment(this.e,path.slice('/knowledge-comment/'.length),await req.json());await this.state.storage.setAlarm(Date.now()+100);return r;}
  if(path==='/wake'){await this.state.storage.setAlarm(Date.now()+100);return json({queued:true});}
  if(path==='/images-recover')return recoverImages(this.e,await req.json());
  if(path.startsWith('/image-upload/'))return uploadImage(this.e,path.slice('/image-upload/'.length),req);
  if(path.startsWith('/image-delete/'))return deleteImage(this.e,path.slice('/image-delete/'.length));
  if(path==='/notion-attempts-sync'){const b=await req.json<any>();if(!/^[a-f0-9-]{36}$/i.test(b.exam_id))throw new Fault('invalid_exam_id');const pages=await new Notion(this.e).query(DS.attempts,{property:'所属试卷',relation:{contains:b.exam_id}}),run=crypto.randomUUID();await pageTasks(this.e,pages,'notion-attempts:'+run+':');await this.state.storage.setAlarm(Date.now()+100);return json({queued:pages.length,run},202);}
  if(path==='/reviews-sync'){const input=await req.json<any>().catch(()=>({}));if(input.submission_id&&!/^[a-f0-9-]{36}$/i.test(input.submission_id))throw new Fault('invalid_submission_id');const query="SELECT DISTINCT record_id id FROM tasks WHERE kind='write' AND record_id IS NOT NULL";const pages=input.submission_id?await this.e.DB.prepare(query+' AND id LIKE ?').bind('write:'+input.submission_id+':%').all<{id:string}>():{results:await new Notion(this.e).query(DS.attempts)},run=crypto.randomUUID();await pageTasks(this.e,pages.results,'reviews:'+run+':');await this.state.storage.setAlarm(Date.now()+100);return json({queued:pages.results.length,run},202);}
  if(path==='/questions-sync'){const pages=await new Notion(this.e).query(DS.questions,{or:[{property:'出题状态',select:{equals:'题目已出好'}},{property:'出题状态',select:{equals:'已发布'}}]}),run=crypto.randomUUID();await pageTasks(this.e,pages,'questions:'+run+':');await this.state.storage.setAlarm(Date.now()+100);return json({queued:pages.length,run},202);}
  if(path==='/knowledge-sync'){const pages=await new Notion(this.e).query(DS.knowledge),run=crypto.randomUUID();for(let i=0;i<pages.length;i+=30){const batch=pages.slice(i,i+30);await this.e.DB.prepare("INSERT OR IGNORE INTO tasks(id,kind,payload,updated_at) VALUES "+batch.map(()=>"(?,'publish',?,?)").join(',')).bind(...batch.flatMap(p=>['knowledge:'+run+':'+p.id,JSON.stringify({id:p.id}),Date.now()])).run();}await this.state.storage.setAlarm(Date.now()+100);return json({queued:pages.length,run},202);}
  if(path==='/metadata-backfill'){const pages=await this.e.DB.prepare('SELECT DISTINCT id FROM exam_versions').all<{id:string}>(),run=crypto.randomUUID();await pageTasks(this.e,pages.results,'metadata:'+run+':','metadata');await this.state.storage.setAlarm(Date.now()+100);return json({queued:pages.results.length,run},202);}
  if(path==='/init'){const n=new Notion(this.e);await n.schema();const b=await req.json<any>().catch(()=>({}));let pages:any[];if(b.exam_id){const p=await n.page(b.exam_id);if(p.parent?.data_source_id!==DS.exams)throw new Fault('outside_exam_source',403);const ids=await n.relations(p,'试题列表');pages=[...await Promise.all(ids.map((id:string)=>n.page(id))),p];if(pages.slice(0,-1).some(p=>p.parent?.data_source_id!==DS.questions))throw new Fault('outside_question_source',403);}else pages=[...await n.query(DS.questions),...await n.query(DS.exams)];const run=crypto.randomUUID();await pageTasks(this.e,pages,'init:'+run+':');await this.state.storage.setAlarm(Date.now()+100);return json({queued:pages.length,run},202);}
  if(path==='/retry'){const b=await req.json<any>();const t=await this.e.DB.prepare('SELECT * FROM tasks WHERE id=?').bind(b.id).first<any>();if(!t)throw new Fault('task_not_found',404);if(t.state==='done')return json({already_done:true});if(t.state==='needs_review'&&b.confirm_absent!==true)throw new Fault('manual_absence_confirmation_required',409);await this.e.DB.prepare("UPDATE tasks SET state='queued',phase=?,available_at=0,error=NULL WHERE id=?").bind(t.state==='needs_review'?(t.phase==='record_posting'?'start':t.phase==='comment_posting'?'record_done':t.phase):t.phase,t.id).run();await this.state.storage.setAlarm(Date.now()+100);return json({queued:true});}
  const match=path.match(/^\/submit\/(.+)$/);if(match){const b=submitSchema.parse(await req.json());
   const hash=await digest(JSON.stringify({exam:match[1],...b}));const previous=await this.e.DB.prepare('SELECT s.id,s.request_hash,COALESCE(r.result,s.result) result FROM submissions s LEFT JOIN submission_review_results r ON r.submission_id=s.id WHERE s.owner=? AND s.client_id=?').bind('learner',b.clientId).first<any>();
   if(previous){if(previous.request_hash!==hash)throw new Fault('idempotency_conflict',409);return json(JSON.parse(previous.result));}
   const row=await this.e.DB.prepare('SELECT data FROM exam_versions WHERE id=? AND version=?').bind(match[1],b.examVersion).first<{data:string}>();const active=await this.e.DB.prepare('SELECT version FROM exam_versions WHERE id=? AND active=1').bind(match[1]).first<{version:number}>();if(!row||!active)throw new Fault('exam_not_available',409);
   const exam:Exam=JSON.parse(row.data);if(exam.hash!==b.examHash)throw new Fault('snapshot_mismatch',409);const imageIds=await validateImages(this.e,exam,b.answers);const grades=gradeExam(exam,b.answers);const id=crypto.randomUUID(),now=Date.now();
   const result={id,examId:exam.id,examVersion:exam.version,examTitle:exam.title,test:exam.test,createdAt:now,score:grades.reduce((a,g)=>a+(g.score??0),0),max:grades.reduce((a,g)=>a+g.max,0),pending:grades.filter(g=>g.score===null).length,grades:grades.map((g,i)=>({...g,answer:exam.questions[i].answer,rubric:exam.questions[i].rubric,questionTitle:exam.questions[i].title,userAnswer:b.answers.find(a=>a.questionId===g.questionId)!.answer,thought:b.answers.find(a=>a.questionId===g.questionId)!.thought,attachments:b.answers.find(a=>a.questionId===g.questionId)!.attachments}))};
   await this.e.DB.batch([this.e.DB.prepare('INSERT INTO submissions(id,owner,client_id,exam_id,exam_version,request_hash,answers,result,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,'learner',b.clientId,exam.id,exam.version,hash,JSON.stringify(b.answers),JSON.stringify(result),now),...claimImages(this.e,imageIds,id),...exam.questions.map((q,i)=>this.e.DB.prepare("INSERT INTO tasks(id,kind,payload,updated_at) VALUES(?,'write',?,?)").bind('write:'+id+':'+q.id,JSON.stringify({q,a:b.answers.find(a=>a.questionId===q.id),g:grades[i],examTitle:exam.title,examId:exam.id,createdAt:now,marker:b.clientId+':'+q.id,test:exam.test}),now))]);
   await this.state.storage.setAlarm(Date.now()+100);return json(result,201);
  }throw new Fault('not_found',404);
 }
 async alarm(){return this.serial(async()=>{const t=await this.e.DB.prepare("SELECT * FROM tasks WHERE state IN ('queued','retry') AND available_at<=? ORDER BY updated_at LIMIT 1").bind(Date.now()).first<any>();if(t)await runTask(this.e,t);const next=await this.e.DB.prepare("SELECT MIN(available_at) time FROM tasks WHERE state IN ('queued','retry')").first<{time:number|null}>();if(next?.time!==null&&next?.time!==undefined)await this.state.storage.setAlarm(Math.max(Date.now()+1000,next.time));await this.e.DB.batch([this.e.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()),this.e.DB.prepare('DELETE FROM limits WHERE expires<?').bind(Date.now())]);});}
}
