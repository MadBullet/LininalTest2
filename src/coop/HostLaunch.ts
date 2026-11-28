/**
 * Optional launcher control endpoint. The packaged Windows game exposes it
 * only on its loopback asset listener. A normal web/Vite host has no endpoint
 * and should keep using its existing same-origin WebSocket.
 */
export async function startLocalCoopHost(fetcher: typeof fetch = fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetcher('/__liminal/host/start', {
      method: 'POST',
      headers: { 'X-Liminal-Local': '1' },
      cache: 'no-store',
    });
  } catch {
    return '';
  }
  if (response.status === 404 || response.status === 405) return '';
  if (!response.ok) {
    throw new Error('Не удалось запустить кооперативный сервер. Проверьте, свободен ли порт 5173.');
  }
  if (!response.headers.get('content-type')?.includes('application/json')) return '';
  const data = await response.json() as { launcher?: string; port?: number };
  if (data.launcher !== 'liminal' || data.port !== 5173) return '';
  return `ws://127.0.0.1:${data.port}/coop-ws`;
}
