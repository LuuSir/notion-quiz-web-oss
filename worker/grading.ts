import {z} from 'zod';
import {Fault,type Question,type Exam,type ResponseItem,type Grade} from './types';
export const normalize=(s:string)=>s.normalize('NFKC').trim();
const ids=z.string().uuid();
export const submitSchema=z.object({examVersion:z.number().int().positive(),examHash:z.string().length(64),clientId:ids,answers:z.array(z.object({questionId:ids,version:z.number().int().positive(),attachments:z.array(ids).max(3).optional(),answer:z.union([z.string().max(12000),z.array(z.enum(['A','B','C','D'])).max(4)]),thought:z.string().max(8000),confidence:z.enum(['确定','不确定','猜测','']),duration:z.number().int().min(0).max(86400),clientId:ids}).strict()).min(1).max(100)}).strict();
export function publicExam(exam:Exam){return {...exam,questions:exam.questions.map(({id,version,hash,title,stem,kind,difficulty,points,options})=>({id,version,hash,title,stem,kind,difficulty,points,options}))};}
export function validateQuestion(q:Question){
 if(!q.stem.trim()||!Number.isFinite(q.points)||q.points<=0||q.points>1000||!Number.isInteger(q.version)||q.version<1)throw new Fault('invalid_question');
 if(q.kind==='essay'&&q.rule!=='人工复核')throw new Fault('essay_requires_manual_review');
 if(['single','multiple'].includes(q.kind)){
  q.answer=q.answer.trim().toUpperCase();
  const answers=q.answer.split(/[\s,，、;；]+/).filter(Boolean);
  if(q.rule!=='选项精确比较'||!answers.length||new Set(answers).size!==answers.length||answers.some(a=>!q.options.some(o=>o.id===a))||(q.kind==='single'&&answers.length!==1))throw new Fault('invalid_choice_key');
 }else if(q.kind==='text'){
  if(!['文字精确匹配','数值容差','人工复核'].includes(q.rule)||!q.answer.trim())throw new Fault('invalid_text_rule');
  if(q.rule==='数值容差'&&(!q.tolerance||![q.tolerance.absolute,q.tolerance.relative].every(n=>Number.isFinite(n)&&n>=0)||!strictNumber(q.answer)))throw new Fault('explicit_tolerance_required');
 }
 return q;
}
function strictNumber(s:string){const v=normalize(s);return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)&&Number.isFinite(Number(v));}
export function grade(q:Question,r:ResponseItem):Grade{
 if(r.attachments?.length&&(Array.isArray(r.answer)?r.answer.length===0:!r.answer.trim()))return {questionId:q.id,score:null,max:q.points,verdict:'待复核',explanation:'答案以照片提交，待人工复核，未自动识别或赋分。'};
 if(q.kind==='essay'||q.rule==='人工复核')return {questionId:q.id,score:null,max:q.points,verdict:'待复核',explanation:'待人工复核，未自动赋分。'};
 let correct=false;
 if(q.kind==='single'){
  if(typeof r.answer!=='string'||(r.answer!==''&&!q.options.some(o=>o.id===r.answer)))throw new Fault('invalid_choice');
  correct=r.answer===q.answer;
 }else if(q.kind==='multiple'){
  if(!Array.isArray(r.answer)||new Set(r.answer).size!==r.answer.length||r.answer.some(a=>!q.options.some(o=>o.id===a)))throw new Fault('invalid_choices');
  correct=JSON.stringify([...r.answer].sort())===JSON.stringify(q.answer.split(/[\s,，、;；]+/).filter(Boolean).sort());
 }else{
  if(typeof r.answer!=='string')throw new Fault('invalid_text');
  if(q.rule==='文字精确匹配')correct=normalize(r.answer)===normalize(q.answer);
  else if(q.rule==='数值容差'&&q.tolerance&&strictNumber(r.answer)){const a=Number(normalize(r.answer)),b=Number(normalize(q.answer));correct=Math.abs(a-b)<=q.tolerance.absolute+q.tolerance.relative*Math.abs(b);}
 }
 return {questionId:q.id,score:correct?q.points:0,max:q.points,verdict:correct?'正确':'错误',explanation:q.explanation};
}
export function gradeExam(exam:Exam,answers:ResponseItem[]){
 if(answers.length!==exam.questions.length||new Set(answers.map(x=>x.questionId)).size!==answers.length)throw new Fault('question_set_mismatch');
 return exam.questions.map(q=>{const r=answers.find(a=>a.questionId===q.id);if(!r||r.version!==q.version)throw new Fault('question_version_mismatch');return grade(q,r);});
}
