const CACHE = 'elitecut-models';

export type OnProgress = (loaded: number, total: number) => void;

/** Fetches a model once, then always reads it from this browser's storage. */
export async function loadModel(url: string, onProgress?: OnProgress): Promise<Uint8Array<ArrayBuffer>> {
  const cache = await caches.open(CACHE);
  let response = await cache.match(url);
  if (!response) {
    const reply = await fetch(url).catch(() => {
      throw new Error('The model could not be downloaded. Check your connection and try again');
    });
    if (!reply.ok || !reply.body) throw new Error(`The model could not be downloaded (error ${reply.status})`);
    const total = Number(reply.headers.get('content-length')) || 0;
    const parts: BlobPart[] = [];
    let loaded = 0;
    const reader = reply.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      onProgress?.(loaded, total);
    }
    if (total && loaded < total) throw new Error('The model download was interrupted');
    const file = new Blob(parts);
    // A full disk must not stop a model that has already arrived.
    await cache.put(url, new Response(file)).catch((e) => console.warn('Could not keep the model', e));
    response = new Response(file);
  }
  const body = url.endsWith('.gz') ? response.body!.pipeThrough(new DecompressionStream('gzip')) : response.body;
  return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Adds up the progress of several downloads. */
export function sumProgress(onProgress: (fraction: number) => void) {
  const parts: { loaded: number; total: number }[] = [];
  return (): OnProgress => {
    const part = { loaded: 0, total: 0 };
    parts.push(part);
    return (loaded, total) => {
      Object.assign(part, { loaded, total });
      const all = parts.reduce((sum, p) => sum + p.total, 0);
      if (all) onProgress(Math.min(1, parts.reduce((sum, p) => sum + p.loaded, 0) / all));
    };
  };
}
