export async function api(path: string, method = 'GET', body?: unknown, signal?: AbortSignal) { const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal }); const b: any = await r.json(); if (!r.ok)
    throw new Error(b.error ?? '请求失败'); return b; }
