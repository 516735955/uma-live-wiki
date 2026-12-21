// Some Android WebViews support AbortController but lack reason, timeout or throwIfAborted.
export function cancellationReason(signal) {
  return signal.reason ?? new DOMException('已取消', 'AbortError');
}

export function checkCancelled(signal) {
  if (signal?.aborted) throw cancellationReason(signal);
}

export function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('请求超时', 'TimeoutError')), ms);
  timer.unref?.();
  return controller.signal;
}
