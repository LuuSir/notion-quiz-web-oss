import { z } from 'zod';
import { Fault, json, type Env, type Exam, type ResponseItem } from './types';
import { body } from './security';
import { chunks, Notion, NotionError } from './notion';
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const contextSchema = z.object({ examId: z.string().uuid(), questionId: z.string().uuid(), examVersion: z.coerce.number().int().positive(), examHash: z.string().regex(/^[a-f0-9]{64}$/), clientId: z.string().uuid() }).strict();
export function imageContext(req: Request) { return contextSchema.parse(Object.fromEntries(new URL(req.url).searchParams)); }
export function imageMime(bytes: Uint8Array) { if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return 'image/jpeg'; if (bytes.length >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v))
    return 'image/png'; if (bytes.length >= 16 && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP')
    return 'image/webp'; throw new Fault('unsupported_image', 415); }
const uuid = (s: string) => z.string().uuid().parse(s);
export function imageBlock(fileId: string, caption: string) { return { object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: fileId }, caption: chunks(caption) } }; }
export function imageSummary(row: any) { return { id: row.id, state: row.state, size: row.size, mime: row.mime, filename: row.filename, previewUrl: '/api/uploads/' + row.id + '/content' }; }
async function ownerImage(env: Env, id: string) { const row = await env.DB.prepare("SELECT * FROM answer_images WHERE id=? AND owner='learner' AND state!='deleted'").bind(uuid(id)).first<any>(); if (!row)
    throw new Fault('image_not_found', 404); return row; }
async function imageStorage(env:Env){
    if(!env.NOTION_UPLOAD_PAGE_ID)throw new Fault('image_storage_not_configured',503);
    try{const page=await new Notion(env).page(env.NOTION_UPLOAD_PAGE_ID);if(page.archived||page.in_trash)throw new Fault('image_storage_unavailable',503);}
    catch(error){if(error instanceof NotionError&&[403,404].includes(error.status))throw new Fault('image_storage_unavailable',503);throw error;}
}
async function attachImage(env:Env,row:any,confirmAbsent=false){
    const n=new Notion(env),marker='[quiz-upload:'+row.id+']';
    const matching=(row.state==='attaching'?await n.all('/blocks/'+env.NOTION_UPLOAD_PAGE_ID+'/children'):[]).filter((b:any)=>!b.archived&&!b.in_trash&&b.type==='image'&&b.image.caption?.map((r:any)=>r.plain_text??r.text?.content??'').join('')===marker);
    if(matching.length>1)throw new Fault('image_outcome_unknown',409);
    let blockId=row.notion_block_id??matching[0]?.id;
    if(!blockId){
        if(row.state==='attaching'&&!confirmAbsent)throw new Fault('image_outcome_unknown',409);
        await env.DB.prepare("UPDATE answer_images SET state='attaching',updated_at=? WHERE id=?").bind(Date.now(),row.id).run();
        try{const result=await n.api('/blocks/'+env.NOTION_UPLOAD_PAGE_ID+'/children','PATCH',{children:[imageBlock(row.notion_file_id,marker)]});blockId=result.results?.[0]?.id;if(!blockId)throw new Fault('image_outcome_unknown',409);}
        catch(error){
            // An explicit rejection cannot have appended a block. Keep ambiguous
            // transport/5xx outcomes in attaching so retries must reconcile first.
            if(error instanceof NotionError&&[400,401,403,404,409,413,415,422,429].includes(error.status))await env.DB.prepare("UPDATE answer_images SET state='sending',updated_at=? WHERE id=?").bind(Date.now(),row.id).run();
            console.warn(JSON.stringify({category:'image_attach',image_id:row.id,error:error instanceof NotionError?error.code:'image_outcome_unknown'}));throw error;
        }
    }
    await env.DB.prepare("UPDATE answer_images SET notion_block_id=?,state='ready',updated_at=? WHERE id=?").bind(blockId,Date.now(),row.id).run();
    return json(imageSummary(await ownerImage(env,row.id)),201);
}
// Admin-only recovery reuses existing uploaded bytes and never submits answers.
export async function recoverImages(env:Env,input:unknown){
    const b=z.object({ids:z.array(z.string().uuid()).min(1).max(10),confirm_absent:z.boolean().optional()}).strict().parse(input);await imageStorage(env);const results=[];
    for(const id of [...new Set(b.ids)]){try{const row=await ownerImage(env,id);if(['ready','submitted'].includes(row.state)){results.push({id,state:row.state});continue;}if(!row.notion_file_id)throw new Fault('image_bytes_required',409);
        // Reconcile attached images before checking temporary-file expiry.
        try{await attachImage(env,{...row,state:'attaching'});results.push({id,state:'ready'});continue;}catch(error){if(!(error instanceof Fault&&error.code==='image_outcome_unknown'))throw error;}
        if(!b.confirm_absent)throw new Fault('image_absence_confirmation_required',409);
        const file=await new Notion(env).api('/file_uploads/'+row.notion_file_id);if(['expired','failed'].includes(file.status))throw new Fault('notion_image_expired',409);if(file.status!=='uploaded')throw new Fault('image_bytes_required',409);
        await attachImage(env,{...row,state:'attaching'},true);results.push({id,state:'ready'});
    }catch(error){results.push({id,error:error instanceof Fault||error instanceof NotionError?error.message:'image_recovery_failed'});}}
    return json({items:results});
}
async function validContext(env: Env, c: ReturnType<typeof imageContext>) { const row = await env.DB.prepare('SELECT data FROM exam_versions WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM exam_versions a WHERE a.id=? AND a.active=1)').bind(c.examId, c.examVersion, c.examId).first<{
    data: string;
}>(); if (!row)
    throw new Fault('exam_not_available', 409); const exam: Exam = JSON.parse(row.data); if (exam.hash !== c.examHash || !exam.questions.some(q => q.id === c.questionId))
    throw new Fault('image_question_mismatch', 409); }
export async function listImages(env: Env, req: Request) { const c = imageContext(req); const rows = await env.DB.prepare("SELECT * FROM answer_images WHERE owner='learner' AND exam_id=? AND exam_version=? AND exam_hash=? AND question_id=? AND client_id=? AND state IN ('ready','submitted') ORDER BY created_at,id").bind(c.examId, c.examVersion, c.examHash, c.questionId, c.clientId).all<any>(); return json({ items: rows.results.map(imageSummary), maxImages: 3, maxBytes: MAX_IMAGE_BYTES }); }
export async function uploadImage(env: Env, id: string, req: Request) {
    uuid(id);
    if (!env.NOTION_UPLOAD_PAGE_ID)
        throw new Fault('image_storage_not_configured', 503);
    const c = imageContext(req);
    await validContext(env, c);
    const data = await body(req, MAX_IMAGE_BYTES), mime = imageMime(data);
    if (req.headers.get('Content-Type')?.split(';')[0] !== mime)
        throw new Fault('image_type_mismatch', 415);
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).map(x => x.toString(16).padStart(2, '0')).join('');
    let row = await env.DB.prepare('SELECT * FROM answer_images WHERE id=?').bind(id).first<any>();
    if (row) {
        if (row.owner !== 'learner' || row.exam_id !== c.examId || row.exam_version !== c.examVersion || row.exam_hash !== c.examHash || row.question_id !== c.questionId || row.client_id !== c.clientId || row.sha256 !== sha256)
            throw new Fault('image_idempotency_conflict', 409);
        if (row.state === 'ready' || row.state === 'submitted')
            return json(imageSummary(row));
        if (row.state === 'deleted')
            throw new Fault('image_deleted', 409);
    }
    else {
        await imageStorage(env);
        const count = await env.DB.prepare("SELECT COUNT(*) n FROM answer_images WHERE owner='learner' AND exam_id=? AND question_id=? AND client_id=? AND state!='deleted'").bind(c.examId, c.questionId, c.clientId).first<{
            n: number;
        }>();
        if (count!.n >= 3)
            throw new Fault('image_limit', 409);
        const daily = await env.DB.prepare("SELECT COUNT(*) n FROM answer_images WHERE owner='learner' AND created_at>?").bind(Date.now() - 86400000).first<{
            n: number;
        }>();
        if (daily!.n >= 40)
            throw new Fault('image_daily_limit', 429);
        const filename = 'answer-' + id + '.' + ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[mime]);
        await env.DB.prepare("INSERT INTO answer_images(id,owner,exam_id,exam_version,exam_hash,question_id,client_id,mime,size,sha256,filename,created_at,updated_at) VALUES(?,'learner',?,?,?,?,?,?,?,?,?,?,?)").bind(id, c.examId, c.examVersion, c.examHash, c.questionId, c.clientId, mime, data.length, sha256, filename, Date.now(), Date.now()).run();
        row = await ownerImage(env, id);
    }
    const n = new Notion(env);
    if (!env.NOTION_UPLOAD_PAGE_ID)
        throw new Fault('image_storage_not_configured', 503);
    if(row.state==='attaching')return attachImage(env,row);
    if (!row.notion_file_id) {
        const f = await n.api('/file_uploads', 'POST', { mode: 'single_part', filename: row.filename, content_type: mime });
        uuid(f.id);
        row.notion_file_id = f.id;
        await env.DB.prepare("UPDATE answer_images SET notion_file_id=?,state='sending',updated_at=? WHERE id=?").bind(f.id, Date.now(), id).run();
    }
    const file = await n.api('/file_uploads/' + row.notion_file_id);
    if (['expired', 'failed'].includes(file.status))
        throw new Fault('notion_image_expired', 409);
    if (file.status !== 'uploaded') {
        const form = new FormData();
        form.append('file', new Blob([data], { type: mime }), row.filename);
        const sent = await n.api('/file_uploads/' + row.notion_file_id + '/send', 'POST', form);
        if (sent.status !== 'uploaded')
            throw new Fault('notion_image_not_ready', 503);
    }
    return attachImage(env,row);
}
export async function imageContent(env: Env, id: string) {
    const row = await ownerImage(env, id);
    if (!['ready', 'submitted'].includes(row.state) || !row.notion_block_id)
        throw new Fault('image_not_ready', 409);
    const block = await new Notion(env).api('/blocks/' + row.notion_block_id), source = block.image?.file?.url;
    if (block.archived || block.in_trash || !source)
        throw new Fault('notion_image_unavailable', 404);
    const url = new URL(source);
    if (url.protocol !== 'https:' || !['amazonaws.com', 'notionusercontent.com', 'notion-static.com'].some(h => url.hostname === h || url.hostname.endsWith('.' + h)))
        throw new Fault('invalid_image_host', 502);
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (!response.ok || Number(response.headers.get('Content-Length')) > MAX_IMAGE_BYTES) {
        await response.body?.cancel();
        throw new Fault('image_download_failed', 502);
    }
    return new Response(response.body, { headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' } });
}
export async function deleteImage(env: Env, id: string) { const row = await env.DB.prepare("SELECT * FROM answer_images WHERE id=? AND owner='learner'").bind(uuid(id)).first<any>(); if (!row)
    throw new Fault('image_not_found', 404); if (row.submission_id)
    throw new Fault('submitted_image_locked', 409); if (row.state === 'deleted')
    return json({ deleted: true }); if (row.state === 'attaching' && !row.notion_block_id)
    throw new Fault('image_outcome_unknown', 409); if (row.notion_block_id)
    await new Notion(env).api('/blocks/' + row.notion_block_id, 'DELETE'); await env.DB.prepare("UPDATE answer_images SET state='deleted',updated_at=? WHERE id=?").bind(Date.now(), id).run(); return json({ deleted: true }); }
export async function validateImages(env: Env, exam: Exam, answers: ResponseItem[]) { const ids = answers.flatMap(a => a.attachments ?? []); if (new Set(ids).size !== ids.length)
    throw new Fault('duplicate_image', 400); const rows: any[] = []; for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    rows.push(...(await env.DB.prepare('SELECT * FROM answer_images WHERE id IN (' + chunk.map(() => '?').join(',') + ')').bind(...chunk).all<any>()).results);
} for (const a of answers)
    for (const id of a.attachments ?? []) {
        const r = rows.find(r => r.id === id);
        if (!r || r.owner !== 'learner' || r.exam_id !== exam.id || r.exam_version !== exam.version || r.exam_hash !== exam.hash || r.question_id !== a.questionId || r.client_id !== a.clientId || r.state !== 'ready' || r.submission_id)
            throw new Fault('image_question_mismatch', 409);
    } return ids; }
export async function commentImages(env: Env, a: ResponseItem) { const rows = []; for (const id of a.attachments ?? []) {
    const row = await ownerImage(env, id);
    if (!row.notion_file_id || row.question_id !== a.questionId || row.client_id !== a.clientId || row.state !== 'submitted')
        throw new Fault('image_question_mismatch', 409);
    rows.push(row);
} return rows; }
export function claimImages(env: Env, ids: string[], submissionId: string) { const statements = []; for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    statements.push(env.DB.prepare("UPDATE answer_images SET state='submitted',submission_id=?,updated_at=? WHERE id IN (" + chunk.map(() => '?').join(',') + ") AND submission_id IS NULL").bind(submissionId, Date.now(), ...chunk));
} return statements; }
