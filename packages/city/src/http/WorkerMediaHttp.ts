/** Worker 媒体下载只使用宿主 Fetch；保留主动取消与整次下载的时限。 */
export async function outbound_http_fetch(url: string | URL, init: Pick<RequestInit, "signal"> = {}): Promise<Response> {
  const timeout = AbortSignal.timeout(30_000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(url, { signal });
}
