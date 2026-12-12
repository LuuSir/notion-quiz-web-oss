import { useEffect, useRef, useState } from 'react';
import { api } from './api';
const MAX_BYTES = 4 * 1024 * 1024;
export function ImageGallery({ ids = [] }: {
    ids?: string[];
}) { return ids.length ? <div className="answer-image-grid">{ids.map((id, i) => <a key={id} href={'/api/uploads/' + id + '/content'} target="_blank" rel="noreferrer"><img src={'/api/uploads/' + id + '/content'} alt={'作答照片 ' + (i + 1)} loading="lazy"/></a>)}</div> : null; }
async function preparePhoto(file: File) {
    if (file.size > 25 * 1024 * 1024)
        throw new Error('原照片超过25MB，请先缩小图片。');
    let bitmap: ImageBitmap;
    try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    }
    catch {
        throw new Error('无法读取这张照片，请转为 JPG、PNG 或 WebP 后重试。');
    }
    try {
        const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx)
            throw new Error('当前浏览器无法处理照片。');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [.9, .8, .65]) {
            const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
            if (blob && blob.size <= MAX_BYTES)
                return blob;
        }
        throw new Error('压缩后仍超过4MB，请裁剪照片后重试。');
    }
    finally {
        bitmap.close();
    }
}
const messages: Record<string, string> = { image_storage_unavailable: 'Notion 图片附件页在回收站或当前无法访问，请恢复附件页后重试；原照片仍保留在本次重试中。', image_storage_not_configured: '图片存储尚未配置，请联系管理员。', notion_http_429: 'Notion 暂时限流，请稍后重试同一张照片。', image_limit: '每题最多3张照片，请先移除不需要的照片。', image_daily_limit: '近24小时已上传40张照片，请稍后再试。', body_too_large: '照片超过4MB，请缩小后重试。', unsupported_image: '仅支持JPG、PNG或WebP图片。', image_outcome_unknown: '上传结果尚未确认，请点“重试上传”核对，避免重复添加。', notion_image_expired: '临时上传已失效，请移除此照片并重新选择。', image_question_mismatch: '照片与当前题目不匹配，请重新打开试卷。', submitted_image_locked: '交卷后的照片已锁定，不能移除。' };
export default function AnswerImages({ examId, examVersion, examHash, questionId, clientId, ids = [], disabled, onChange, onBusy }: {
    examId: string;
    examVersion: number;
    examHash: string;
    questionId: string;
    clientId: string;
    ids?: string[];
    disabled: boolean;
    onChange: (ids: string[]) => void;
    onBusy: (busy: boolean) => void;
}) {
    const [working, setWorking] = useState(false), [error, setError] = useState(''), [job, setJob] = useState<{
        id: string;
        blob: Blob;
    }>(), [status, setStatus] = useState('');
    const current = useRef(ids), change = useRef(onChange), busy = useRef(onBusy);
    current.current = ids;
    change.current = onChange;
    busy.current = onBusy;
    const query = new URLSearchParams({ examId, examVersion: String(examVersion), examHash, questionId, clientId }).toString();
    useEffect(() => { if (disabled)
        return; let mounted = true; const controller = new AbortController(); busy.current(true); api('/uploads?' + query, 'GET', undefined, controller.signal).then(b => { if (mounted) {
        const restored = b.items.filter((p: any) => p.state === 'ready').map((p: any) => p.id);
        if (JSON.stringify(restored) !== JSON.stringify(current.current))
            change.current(restored);
    } }).catch(e => { if (mounted && e.name !== 'AbortError')
        setError('暂时无法读取照片，请刷新后重试。'); }).finally(() => { if (mounted)
        busy.current(false); }); return () => { mounted = false; controller.abort(); busy.current(false); }; }, [query]);
    async function send(item: {
        id: string;
        blob: Blob;
    }) { const response = await fetch('/api/uploads/' + item.id + '?' + query, { method: 'PUT', headers: { 'Content-Type': item.blob.type }, body: item.blob }); const result = await response.json() as {
        error?: string;
    }; if (!response.ok)
        throw new Error(messages[result.error ?? ''] ?? '照片上传未成功，请重试此照片。'); const next = [...new Set([...current.current, item.id])]; current.current = next; change.current(next); setJob(undefined); setStatus('照片已保存，交卷时附到本题评论。'); }
    async function choose(files: FileList | null) { if (!files?.length || disabled || working)
        return; if (files.length + current.current.length > 3) {
        setError('每题最多3张照片，请减少选择数量。');
        return;
    } setError(''); setWorking(true); busy.current(true); try {
        for (const file of Array.from(files)) {
            setStatus('正在处理并上传照片…');
            const item = { id: crypto.randomUUID(), blob: await preparePhoto(file) };
            setJob(item);
            await send(item);
        }
    }
    catch (e) {
        setError((e as Error).message);
        setStatus('照片尚未确认保存。');
    }
    finally {
        setWorking(false);
        busy.current(false);
    } }
    async function retry() { if (!job)
        return; setWorking(true); busy.current(true); setError(''); try {
        await send(job);
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setWorking(false);
        busy.current(false);
    } }
    async function remove(id: string) { setWorking(true); busy.current(true); setError(''); try {
        await api('/uploads/' + id, 'DELETE');
        const next = current.current.filter(x => x !== id);
        current.current = next;
        change.current(next);
        if (job?.id === id)
            setJob(undefined);
    }
    catch (e) {
        if(job?.id===id&&(e as Error).message==='image_not_found'){setJob(undefined);setStatus('未上传的照片已取消。');}else setError(messages[(e as Error).message] ?? '照片未能移除，请稍后重试。');
    }
    finally {
        setWorking(false);
        busy.current(false);
    } }
    return <section className="answer-images"><h3>作答照片 <small>可选 · {ids.length} / 3</small></h3><p className="list-hint">可上传手写解答或草稿。照片会先保存到你的 Notion 附件页，交卷后附到本题评论和作答记录。只传照片时待人工复核；已填选项或文字的客观题仍按原规则评分。</p><ImageGallery ids={ids}/>{!disabled && ids.length > 0 && <div className="photo-remove-row">{ids.map((id, i) => <button type="button" key={id} disabled={working} onClick={() => remove(id)}>移除照片 {i + 1}</button>)}</div>}{!disabled && <div className="photo-pickers"><label className="photo-pick">选择照片<input className="sr-only" aria-label="选择作答照片" type="file" accept="image/*" multiple disabled={working || ids.length >= 3 || !!job} onChange={e => { void choose(e.target.files); e.target.value = ''; }}/></label><label className="photo-pick">拍照<input className="sr-only" aria-label="拍摄作答照片" type="file" accept="image/*" capture="environment" disabled={working || ids.length >= 3 || !!job} onChange={e => { void choose(e.target.files); e.target.value = ''; }}/></label></div>}{job && !working && <div className="photo-retry"><button type="button" onClick={retry}>重试上传</button><button type="button" onClick={() => remove(job.id)}>取消此照片</button></div>}<p role="status" className="list-hint">{status || '图片自动压缩，每张最多4MB。上传后可在本机草稿中恢复。'}</p>{error && <p role="alert" className="error">{error}</p>}</section>;
}
