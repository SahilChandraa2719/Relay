import { auth } from './firebase';
import { fileToBase64 } from './validation';

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  return user.getIdToken();
}

export async function uploadMediaFile(file: File): Promise<{
  url: string;
  mediaType: 'image' | 'video';
  sizeBytes: number;
}> {
  const token = await getIdToken();
  const dataBase64 = await fileToBase64(file);
  const res = await fetch('/api/media/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      mimeType: file.type,
      dataBase64,
    }),
  });
  const data = (await res.json()) as {
    url?: string;
    mediaType?: 'image' | 'video';
    sizeBytes?: number;
    error?: string;
  };
  if (!res.ok || !data.url || !data.mediaType) {
    throw new Error(data.error || 'Media upload failed.');
  }
  return {
    url: data.url,
    mediaType: data.mediaType,
    sizeBytes: data.sizeBytes || 0,
  };
}

export async function aiComposeAssist(params: {
  draft: string;
  mode: 'polish' | 'concise' | 'expand' | 'tags' | 'caption';
  mediaType?: 'none' | 'image' | 'video';
}): Promise<{ text?: string; tags?: string[] }> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/compose', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as { text?: string; tags?: string[]; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'AI assist request failed.');
  }
  return data;
}

export async function aiSummarizeThread(params: {
  postContent: string;
  comments: string[];
}): Promise<{ summary: string; takeaways: string[] }> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/summarize', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    summary?: string;
    takeaways?: string[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'AI summary request failed.');
  }
  return {
    summary: data.summary || '',
    takeaways: Array.isArray(data.takeaways) ? data.takeaways : [],
  };
}

export async function aiStreamChat(params: {
  messages: Array<{ role: 'user' | 'model'; text: string }>;
  systemMode: 'general' | 'writing' | 'research' | 'coding';
  onDelta: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const token = await getIdToken();
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      messages: params.messages,
      systemMode: params.systemMode,
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    let errText = 'AI chat failed.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(errText);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('Streaming response unavailable.');
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith('data:')) continue;
      const raw = line.slice(5).trim();
      if (!raw) continue;
      try {
        const evt = JSON.parse(raw) as { delta?: string; done?: boolean; error?: string };
        if (evt.error) throw new Error(evt.error);
        if (evt.delta) params.onDelta(evt.delta);
      } catch (err) {
        if (err instanceof Error && err.message !== 'Unexpected end of JSON input') {
          throw err;
        }
      }
    }
  }
}
