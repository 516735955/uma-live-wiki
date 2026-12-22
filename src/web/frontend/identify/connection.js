const savedKey = 'identify-release';
export function savedRelease() {
  try { return localStorage.getItem(savedKey); } catch { return null; }
}
export function rememberRelease(value) {
  try {
    if (value) localStorage.setItem(savedKey,value);
    else localStorage.removeItem(savedKey);
  } catch { /* Storage-disabled browsers can still use the active game. */ }
}

// AbortSignal.any is missing in some embedded browsers. The timeout covers the
// response body as well as the handshake. A superseded watch never retries.
export async function transfer(url, {body, signal, limit, retry=false, decode}) {
  for (let attempt=0; ; attempt++) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort',abort,{once:true});
    const timer = setTimeout(abort,limit);
    try {
      const res = await fetch(url,{cache:'no-store',credentials:'same-origin',
        priority:body?'high':'auto',signal:controller.signal,
        ...(body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
      if (!res.ok) {
        const message = (await res.json().catch(()=>null))?.message;
        throw Object.assign(new Error(message || '连接中断，请重试'),{status:res.status});
      }
      return await decode(res,controller.signal);
    } catch (error) {
      if (attempt || !retry || signal?.aborted || error.status<500) throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
    }
  }
}
