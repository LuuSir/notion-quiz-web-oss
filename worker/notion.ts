import {DS,key,Fault,type Env,type Question} from './types';
export class NotionError extends Error{constructor(public code:string,public status:number,public uncertain=false){super(code);}}
export class Notion {
 constructor(private env:Env){}
 async api(path:string,method='GET',body?:unknown):Promise<any>{
  const token=(this.env.NOTION_TOKEN??this.env.notion)?.trim();
  if(!token)throw new Fault('notion_token_required',503);
  if(/[^\x21-\x7e]/.test(token))throw new Fault('notion_token_contains_invalid_characters',503);
  const multipart=body instanceof FormData;
  let r:Response;try{r=await fetch('https://api.notion.com/v1'+path,{method,headers:{Authorization:'Bearer '+token,'Notion-Version':this.env.NOTION_VERSION,...(!multipart?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:multipart?body:JSON.stringify(body),signal:AbortSignal.timeout(multipart?30000:15000),redirect:'manual'});}catch(error){throw new NotionError(error instanceof Error&&error.name==='TimeoutError'?'notion_timeout':'notion_transport_'+(error instanceof Error?error.name:'unknown'),0,method==='POST'||method==='PATCH');}
  if(!r.ok){await r.body?.cancel();throw new NotionError('notion_http_'+r.status,r.status,r.status>=500&&(method==='POST'||method==='PATCH'));}return r.json();
 }
 page(id:string){return this.api('/pages/'+id);}
 async all(path:string,post?:Record<string,unknown>){let cursor:string|undefined;const rows:any[]=[];for(let i=0;i<100;i++){const b=post?await this.api(path,'POST',{...post,page_size:100,...(cursor?{start_cursor:cursor}:{})}):await this.api(path+(path.includes('?')?'&':'?')+'page_size=100'+(cursor?'&start_cursor='+encodeURIComponent(cursor):''));rows.push(...b.results);if(!b.has_more)return rows;cursor=b.next_cursor;}throw new Fault('notion_pagination_limit',422);}
 async relations(page:any,name:string){const p=page.properties[name];if(!p||p.type!=='relation')throw new Fault('relation_schema_mismatch',422);return p.has_more?(await this.all('/pages/'+page.id+'/properties/'+encodeURIComponent(p.id))).map(x=>x.relation.id):p.relation.map((x:any)=>x.id);}
 async schema(){const out:any={};for(const [k,id] of Object.entries(DS))out[k]=await this.api('/data_sources/'+id);validateSchema(out);return out;}
 query(id:string,filter?:unknown){return this.all('/data_sources/'+id+'/query',filter?{filter}:{});}
 patch(id:string,properties:unknown){return this.api('/pages/'+id,'PATCH',{properties});}
 comments(id:string){return this.all('/comments?block_id='+id);}
 async blocks(id:string,depth=0):Promise<any[]>{if(depth>12)throw new Fault('page_too_deep',422);const rows=await this.all('/blocks/'+id+'/children');for(const r of rows)if(r.has_children)r.children=await this.blocks(r.id,depth+1);return rows;}
}
export const text=(s:string)=>({rich_text:chunks(s)});
export function chunks(s:string){const a=[];for(let i=0;i<s.length;i+=1500)a.push({type:'text',text:{content:s.slice(i,i+1500)}});return a.length?a:[{type:'text',text:{content:''}}];}
export const sel=(s:string)=>({select:{name:s}});
export const rel=(id:string)=>({relation:[{id}]});
export function value(p:any,name:string){const v=p.properties[name];if(!v)return '';if(['rich_text','title'].includes(v.type))return v[v.type].map((x:any)=>x.plain_text??x.text?.content??'').join('');if(v.type==='select')return v.select?.name??'';if(v.type==='number')return v.number;return '';}
export function belongs(p:any,id:string){return p.object==='page'&&key(p.parent?.data_source_id??'')===key(id);}
const required={questions:{'题目':'title','题型':'select','题干':'rich_text','标准答案':'rich_text','判分方式':'select','评分标准':'rich_text','参考解析':'rich_text','分值':'number','出题状态':'select','发布版本':'number','内容哈希':'rich_text','Worker同步':'select','最近同步':'date','关联知识点':'relation','选项 A':'rich_text','选项 B':'rich_text','选项 C':'rich_text','选项 D':'rich_text','难度':'select'},exams:{'试卷名称':'title','试题列表':'relation','试卷状态':'select','试卷版本':'number','Worker同步':'select'},attempts:{'记录名':'title','对应题目':'relation','所属试卷':'relation','我的选项':'select','文字答案':'rich_text','我的思路':'rich_text','自评把握':'select','作答状态':'select','判定':'select','得分':'number','满分':'number','题目版本':'number','题目快照哈希':'rich_text','客户端提交ID':'rich_text','提交时间':'date','评分说明':'rich_text','评论同步':'select','评论ID':'rich_text','来源':'select'}};
export function validateSchema(data:any){validateExamMetadataSchema(data.exams);for(const [ds,props] of Object.entries(required))for(const [name,type] of Object.entries(props))if(data[ds]?.properties?.[name]?.type!==type)throw new Fault('schema_mismatch:'+ds+':'+name,422);for(const [ds,name,target] of [['questions','关联知识点','knowledge'],['exams','试题列表','questions'],['attempts','对应题目','questions'],['attempts','所属试卷','exams']])if(key(data[ds].properties[name].relation.data_source_id)!==key(DS[target as keyof typeof DS]))throw new Fault('relation_target_mismatch',422);
 for(const [ds,name,names] of [['questions','出题状态',['题目已出好','已发布']],['questions','Worker同步',['已同步']],['attempts','判定',['正确','错误','待复核']],['attempts','评论同步',['待同步','已同步','同步失败']],['attempts','来源',['手机网页']],['exams','试卷状态',['准备中','可作答','已完成','已归档']]] as const){const choices=data[ds].properties[name].select.options.map((x:any)=>x.name);if(names.some(n=>!choices.includes(n)))throw new Fault('select_options_mismatch:'+name,422);} }
export function question(p:any):Question{
 const kinds:Record<string,Question['kind']>={'单选题':'single','多选题':'multiple','填空题':'text','简答题':'essay'};const kind=kinds[value(p,'题型')];if(!kind)throw new Fault('unsupported_question_type',422);
 const rubric=value(p,'评分标准');let tolerance; if(value(p,'判分方式')==='数值容差'){try{const rule=JSON.parse(rubric);if(rule.type!=='numeric')throw Error();tolerance={absolute:rule.absolute,relative:rule.relative};}catch{throw new Fault('explicit_tolerance_required',422);}}
 return {id:p.id,version:value(p,'发布版本')||1,hash:'',title:value(p,'题目'),stem:value(p,'题干'),kind,difficulty:value(p,'难度'),points:value(p,'分值'),options:['A','B','C','D'].filter(a=>value(p,'选项 '+a)).map(a=>({id:a,text:value(p,'选项 '+a)})),answer:value(p,'标准答案'),rule:value(p,'判分方式'),rubric,explanation:value(p,'参考解析'),...(tolerance?{tolerance}:{})};
}

const metadataTypes:Record<string,string>={'日期':'date','课程':'select','章节':'rich_text','专题':'rich_text','试卷类型':'select','综合难度':'select','覆盖知识点':'relation','出卷方式':'select','学习目标':'rich_text','计划截止':'date','满分':'number'};
export function validateExamMetadataSchema(source:any){
 for(const [name,type] of Object.entries(metadataTypes)){const p=source.properties?.[name];if(p&&p.type!==type)throw new Fault('schema_mismatch:exams:'+name,422);}
 const relation=source.properties?.['覆盖知识点'];
 if(relation&&relation.relation?.data_source_id?.replaceAll('-','')!==DS.knowledge.replaceAll('-',''))throw new Fault('relation_target_mismatch:exams:覆盖知识点',422);
}
