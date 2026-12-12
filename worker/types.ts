export interface Env {DB:D1Database; ASSETS:Fetcher; COORDINATOR:DurableObjectNamespace; NOTION_TOKEN?:string; NOTION_UPLOAD_PAGE_ID?:string; notion?:string; NOTION_VERIFICATION_TOKEN?:string; ADMIN_TOKEN?:string; APP_PASSWORD?:string; SESSION_SECRET?:string; NOTION_WORKSPACE_ID?:string; NOTION_SUBSCRIPTION_ID?:string; BOOTSTRAP_NONCE?:string; TEST_EXAM_ID:string; NOTION_VERSION:string; LEARNING_TIME_ZONE?:string; LEARNING_DAY_START_HOUR?:string;}
export const DS={knowledge:'10000000-0000-4000-8000-000000000010',questions:'10000000-0000-4000-8000-000000000011',exams:'10000000-0000-4000-8000-000000000012',attempts:'10000000-0000-4000-8000-000000000013',mastery:'10000000-0000-4000-8000-000000000014',notes:'10000000-0000-4000-8000-000000000015'};
export const key=(s:string)=>s.replaceAll('-','').toLowerCase();
export type Kind='single'|'multiple'|'text'|'essay';
export interface Question {id:string;version:number;hash:string;title:string;stem:string;kind:Kind;difficulty:string;points:number;options:{id:string;text:string}[];answer:string;rule:string;rubric:string;explanation:string;tolerance?:{absolute:number;relative:number};}
export type PublicQuestion=Pick<Question,'id'|'version'|'hash'|'title'|'stem'|'kind'|'difficulty'|'points'|'options'>;
export interface Exam {id:string;version:number;hash:string;title:string;questions:Question[];test:boolean;}
// Snapshots keep their original wire hash and grading data, including legacy ones.
// Current, mutable Notion metadata lives separately and never invalidates a draft.
export interface ExamMetadata {title:string;date:string|null;course:string|null;chapter:string|null;topic:string|null;examType:string|null;difficulty:string|null;knowledgePointIds:string[];status:string|null;generationMethod:string|null;questionCount:number;totalPoints:number|null;learningGoal:string|null;deadline:string|null;}
export type CompletionState='not_submitted'|'submitted'|'pending_review'|'completed'|'partially_submitted';
export interface ExamSummary extends ExamMetadata {id:string;version:number;hash:string;contentHash:string|null;metadataRevision:number;completed:boolean;completionState:CompletionState;lastSubmissionId:string|null;submissionSource?:'web'|'notion'|null;notionResultId?:string|null;canAnswer:boolean;publishedAt:number;}
export interface ResponseItem {questionId:string;version:number;answer:string|string[];thought:string;confidence:string;duration:number;clientId:string;attachments?:string[];}
export interface Grade {questionId:string;score:number|null;max:number;verdict:'正确'|'部分正确'|'错误'|'待复核';explanation:string;}
export class Fault extends Error {constructor(public code:string,public status=400){super(code);}}
export const json=(b:unknown,status=200)=>Response.json(b,{status,headers:{'Cache-Control':'no-store'}});
