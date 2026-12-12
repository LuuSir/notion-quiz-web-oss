import type {ResponseItem} from '../worker/types';
export interface Draft{clientId:string;answers:ResponseItem[];resultId?:string;frozen?:boolean;}
export const draftKey=(id:string,version:number,hash:string)=>`notion-quiz:v1:${id}:${version}:${hash}`;
export function readDraft(key:string):Draft|undefined{try{const s=localStorage.getItem(key);if(!s)return;const d=JSON.parse(s);if(typeof d.clientId!=='string'||!Array.isArray(d.answers))return;return d;}catch{return;}}
