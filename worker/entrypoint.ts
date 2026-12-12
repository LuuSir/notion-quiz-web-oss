import {WorkerEntrypoint} from 'cloudflare:workers';
import {Fault,type Env} from './types';
import apiWorker from './index';
import {knowledgeNodeInfo} from './knowledge-comments';
import {knowledgeCatalogue} from './knowledge';
export {default,SyncCoordinator} from './index';
// These methods are reachable through an explicitly configured Service Binding,
// not through the quiz Worker's public HTTP router or an unauthenticated proxy.
export class KnowledgeReader extends WorkerEntrypoint<Env>{
 async node(id:string){try{return {ok:true,data:await knowledgeNodeInfo(this.env,id)};}catch{return {ok:false,status:404};}}
 async catalogue(query:unknown={}){try{return {ok:true,data:await knowledgeCatalogue(this.env,query)};}catch(e){return {ok:false,status:e instanceof Fault?e.status:503};}}
}

export class KnowledgeCommentAPI extends WorkerEntrypoint<Env>{
 async fetch(req:Request){const p=new URL(req.url).pathname;if(!/^\/api\/(me|login|logout)$/.test(p)&&!/^\/api\/knowledge\/[a-f0-9-]{36}(?:\/comments(?:\/[a-f0-9-]{36})?)?$/.test(p))return new Response('Not found',{status:404});return apiWorker.fetch(req,this.env,this.ctx);}
}
