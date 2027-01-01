import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Load Firebase client config (public projectId / apiKey only)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseApiKey = '';
if (fs.existsSync(firebaseConfigPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));
    firebaseApiKey = typeof raw.apiKey === 'string' ? raw.apiKey : '';
  } catch (err) {
    console.error('Failed to read firebase-applet-config.json:', err);
  }
}

// Gemini SDK client (server-side only)
const geminiApiKey = process.env.GEMINI_API_KEY || '';
const ai = new GoogleGenAI({
  apiKey: geminiApiKey,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Uploads directory setup
const UPLOADS_DIR = path.resolve(__dirname, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const ALLOWED_MEDIA_TYPES: Record<string, { ext: string; maxBytes: number; mediaType: 'image' | 'video' }> = {
  'image/jpeg': { ext: 'jpg', maxBytes: 8 * 1024 * 1024, mediaType: 'image' },
  'image/png': { ext: 'png', maxBytes: 8 * 1024 * 1024, mediaType: 'image' },
  'image/webp': { ext: 'webp', maxBytes: 8 * 1024 * 1024, mediaType: 'image' },
  'image/gif': { ext: 'gif', maxBytes: 8 * 1024 * 1024, mediaType: 'image' },
  'video/mp4': { ext: 'mp4', maxBytes: 25 * 1024 * 1024, mediaType: 'video' },
  'video/webm': { ext: 'webm', maxBytes: 25 * 1024 * 1024, mediaType: 'video' },
  'video/quicktime': { ext: 'mov', maxBytes: 25 * 1024 * 1024, mediaType: 'video' },
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

function matchesMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/png':
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    case 'image/gif':
      return buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a';
    case 'image/webp':
      return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'video/webm':
      return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    case 'video/mp4':
    case 'video/quicktime':
      return buf.subarray(4, 8).toString('ascii') === 'ftyp';
    default:
      return false;
  }
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

const tokenCache = new Map<string, { user: VerifiedUser; expiresAt: number }>();

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedUser | null> {
  if (!idToken || idToken.length < 40 || !firebaseApiKey) return null;
  const cacheKey = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const u = data.users?.[0];
    if (!u?.localId) return null;
    const verified: VerifiedUser = {
      uid: u.localId,
      email: u.email || '',
      emailVerified: Boolean(u.emailVerified),
    };
    if (tokenCache.size > 500) {
      const oldest = tokenCache.keys().next().value;
      if (oldest) tokenCache.delete(oldest);
    }
    tokenCache.set(cacheKey, { user: verified, expiresAt: Date.now() + 60_000 });
    return verified;
  } catch {
    return null;
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const user = await verifyFirebaseIdToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session token. Please sign in again.' });
    return;
  }
  req.user = user;
  next();
}

function getAiErrorMessage(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      message: 'AI assistant is waiting for a Gemini API key in Settings > Secrets.',
    };
  }
  if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(msg)) {
    return {
      status: 403,
      message: 'Please check your Gemini API key in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(msg)) {
    return {
      status: 429,
      message: 'AI rate limit reached right now. Please try again in a moment.',
    };
  }
  if (/NOT_FOUND|404/i.test(msg)) {
    return {
      status: 502,
      message: 'The configured AI model is temporarily unavailable.',
    };
  }
  return {
    status: 500,
    message: 'AI request failed. Please try again.',
  };
}

// --- Express App ---
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Basic security headers (compatible with AI Studio iframe embedding)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Media serving route with HTTP range support for videos
app.get('/api/media/:filename', (req: Request, res: Response) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-f0-9\-]+\.(jpg|png|webp|gif|mp4|webm|mov)$/i.test(filename)) {
    res.status(400).json({ error: 'Invalid media identifier.' });
    return;
  }
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Media not found.' });
    return;
  }
  const ext = path.extname(filename).slice(1).toLowerCase();
  const contentType = EXT_TO_MIME[ext] || 'application/octet-stream';
  const stat = fs.statSync(resolved);
  const total = stat.size;

  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Accept-Ranges', 'bytes');

  const range = req.headers.range;
  if (range && contentType.startsWith('video/')) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (!match) {
      res.status(416).end();
      return;
    }
    const start = parseInt(match[1], 10);
    const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
    if (start >= total || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(resolved, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(total));
  fs.createReadStream(resolved).pipe(res);
});

// Upload endpoint (larger body parser scoped strictly here)
const uploadSchema = z.object({
  mimeType: z.string().min(3).max(60),
  dataBase64: z.string().min(16),
});

app.post(
  '/api/media/upload',
  express.json({ limit: '38mb' }),
  requireAuth,
  (req: AuthedRequest, res: Response) => {
    const parsed = uploadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid upload payload.' });
      return;
    }
    const meta = ALLOWED_MEDIA_TYPES[parsed.data.mimeType.toLowerCase()];
    if (!meta) {
      res.status(415).json({ error: 'Unsupported media type. Use JPG, PNG, WebP, GIF, MP4, WebM, or MOV.' });
      return;
    }
    const cleanBase64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > meta.maxBytes) {
      res.status(413).json({
        error: `File exceeds ${meta.maxBytes / (1024 * 1024)} MB limit for ${meta.mediaType}s.`,
      });
      return;
    }
    if (!matchesMagicBytes(buffer, parsed.data.mimeType.toLowerCase())) {
      res.status(400).json({ error: 'File contents do not match the declared media type.' });
      return;
    }

    const fileName = `${crypto.randomUUID()}.${meta.ext}`;
    const dest = path.resolve(UPLOADS_DIR, fileName);
    if (!dest.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid file destination.' });
      return;
    }
    fs.writeFileSync(dest, buffer);
    res.status(201).json({
      url: `/api/media/${fileName}`,
      mediaType: meta.mediaType,
      sizeBytes: buffer.length,
    });
  }
);

// Standard JSON parser for API routes
app.use('/api', express.json({ limit: '1mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, aiConfigured: Boolean(process.env.GEMINI_API_KEY) });
});

// --- AI Composer Assist (opt-in only, zero censorship) ---
const composeSchema = z.object({
  draft: z.string().max(4500),
  mode: z.enum(['polish', 'concise', 'expand', 'tags', 'caption']),
  mediaType: z.enum(['none', 'image', 'video']).optional(),
});

app.post('/api/ai/compose', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = composeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid compose request.' });
    return;
  }
  const { draft, mode, mediaType } = parsed.data;
  if (!draft.trim() && mode !== 'caption') {
    res.status(400).json({ error: 'Write a short draft or note first so the assistant can help.' });
    return;
  }

  try {
    if (mode === 'tags') {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Generate 3 to 6 concise lowercase single-word or hyphenated topic tags relevant to the user post. Never lecture or censor. Output strict JSON matching the schema.',
        input: `Post draft:\n${draft.trim()}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              tags: {
                type: 'array',
                items: { type: 'string' },
                description: '3 to 6 lowercase topic tags without # prefix',
              },
            },
            required: ['tags'],
          },
        },
        generation_config: { thinking_level: 'low' },
      });
      const parsedOut = JSON.parse(interaction.output_text?.trim() || '{"tags":[]}');
      const tags = Array.isArray(parsedOut.tags)
        ? parsedOut.tags
            .map((t: unknown) =>
              String(t || '')
                .toLowerCase()
                .replace(/^#+/, '')
                .replace(/[^a-z0-9\-]/g, '')
                .slice(0, 24)
            )
            .filter(Boolean)
            .slice(0, 6)
        : [];
      res.json({ tags });
      return;
    }

    const modeInstructions: Record<string, string> = {
      polish: 'Polish the writing for clarity, rhythm, and impact while preserving the author’s exact voice and meaning. Return only the revised post text with no preamble or quotes.',
      concise: 'Tighten this draft to be crisp and punchy without losing the key point. Return only the revised post text with no preamble.',
      expand: 'Expand this idea into a thoughtful, well-structured social post (2–3 short paragraphs max). Preserve the author’s perspective. Return only the post text with no preamble.',
      caption: `Write a sharp, natural social post caption${mediaType && mediaType !== 'none' ? ` for an attached ${mediaType}` : ''}. Base it strictly on the user’s prompt. Return only the caption text with no preamble.`,
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction: `${modeInstructions[mode]} Never censor, preach, or add disclaimers.`,
      input: draft.trim() || `Write a short engaging caption for a new ${mediaType || 'post'}.`,
      generation_config: { thinking_level: 'low' },
    });
    res.json({ text: (interaction.output_text || '').trim() });
  } catch (err) {
    const info = getAiErrorMessage(err);
    res.status(info.status).json({ error: info.message });
  }
});

// --- AI Thread Summary (opt-in only) ---
const summarizeSchema = z.object({
  postContent: z.string().max(5000),
  comments: z.array(z.string().max(1500)).max(40),
});

app.post('/api/ai/summarize', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = summarizeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid summary request.' });
    return;
  }
  try {
    const transcript = [
      `Post: ${parsed.data.postContent}`,
      parsed.data.comments.length
        ? `Comments:\n${parsed.data.comments.map((c, i) => `${i + 1}. ${c}`).join('\n')}`
        : 'Comments: (none yet)',
    ].join('\n\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'Summarize the post and discussion neutrally and concisely without judgment or censorship. Return strict JSON.',
      input: transcript,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            takeaways: { type: 'array', items: { type: 'string' } },
          },
          required: ['summary', 'takeaways'],
        },
      },
      generation_config: { thinking_level: 'low' },
    });
    const out = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json({
      summary: typeof out.summary === 'string' ? out.summary : '',
      takeaways: Array.isArray(out.takeaways) ? out.takeaways.map(String).slice(0, 5) : [],
    });
  } catch (err) {
    const info = getAiErrorMessage(err);
    res.status(info.status).json({ error: info.message });
  }
});

// --- AI Companion Streaming Chat (stateless store: false for user privacy) ---
const chatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        text: z.string().min(1).max(6000),
      })
    )
    .min(1)
    .max(30),
  systemMode: z.enum(['general', 'writing', 'research', 'coding']).optional(),
});

app.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat message history.' });
    return;
  }

  const modeSystem: Record<string, string> = {
    general: 'You are Relay AI, a private, direct, capable assistant built into the Relay social platform. Keep answers crisp, helpful, and free of fluff or preachy disclaimers.',
    writing: 'You are Relay AI in Writing Studio mode. Help draft essays, social posts, threads, scripts, and sharp copy in the user’s authentic voice.',
    research: 'You are Relay AI in Research mode. Synthesize ideas clearly, structure pros/cons, and give concise analytical breakdowns.',
    coding: 'You are Relay AI in Engineering mode. Write clean, secure, idiomatic code with brief clear explanations.',
  };

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  try {
    const inputSteps = parsed.data.messages.map((m) =>
      m.role === 'user'
        ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: m.text }] }
        : { type: 'model_output' as const, content: [{ type: 'text' as const, text: m.text }] }
    );

    const stream = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction: modeSystem[parsed.data.systemMode || 'general'],
      input: inputSteps,
      stream: true,
    });

    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        res.write(`data: ${JSON.stringify({ delta: event.delta.text })}\n\n`);
      }
    }
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    const info = getAiErrorMessage(err);
    res.write(`data: ${JSON.stringify({ error: info.message })}\n\n`);
    res.end();
  }
});

// --- HTTP Server + Real-Time WebSocket Hub ---
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

interface ClientMeta {
  ws: WebSocket;
  userId: string;
  rooms: Set<string>;
}

const clients = new Set<ClientMeta>();
const onlineUsers = new Map<string, number>();

function broadcastPresence(userId: string, online: boolean) {
  const payload = JSON.stringify({ type: 'presence', userId, online });
  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

function broadcastToRoom(roomId: string, senderId: string, payload: Record<string, unknown>) {
  const msg = JSON.stringify(payload);
  for (const client of clients) {
    if (
      client.userId !== senderId &&
      client.rooms.has(roomId) &&
      client.ws.readyState === WebSocket.OPEN
    ) {
      client.ws.send(msg);
    }
  }
}

wss.on('connection', (ws) => {
  let meta: ClientMeta | null = null;
  const authTimer = setTimeout(() => {
    if (!meta) ws.close(4001, 'Auth timeout');
  }, 6000);

  ws.on('message', async (raw) => {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (!meta) {
      if (data.type !== 'auth' || typeof data.token !== 'string') {
        ws.close(4002, 'Authentication required');
        return;
      }
      const user = await verifyFirebaseIdToken(data.token);
      if (!user) {
        ws.close(4003, 'Invalid token');
        return;
      }
      clearTimeout(authTimer);
      meta = { ws, userId: user.uid, rooms: new Set() };
      clients.add(meta);
      const count = (onlineUsers.get(user.uid) || 0) + 1;
      onlineUsers.set(user.uid, count);
      if (count === 1) {
        broadcastPresence(user.uid, true);
      }
      ws.send(
        JSON.stringify({
          type: 'auth:ok',
          onlineUserIds: Array.from(onlineUsers.keys()),
        })
      );
      return;
    }

    if (data.type === 'room:join' && typeof data.conversationId === 'string') {
      const cid = data.conversationId;
      const parts = cid.split('__');
      if (parts.length === 2 && parts.includes(meta.userId)) {
        meta.rooms.add(cid);
      }
      return;
    }

    if (data.type === 'room:leave' && typeof data.conversationId === 'string') {
      meta.rooms.delete(data.conversationId);
      return;
    }

    if (
      (data.type === 'typing:start' || data.type === 'typing:stop') &&
      typeof data.conversationId === 'string'
    ) {
      const cid = data.conversationId;
      if (meta.rooms.has(cid)) {
        broadcastToRoom(cid, meta.userId, {
          type: data.type,
          conversationId: cid,
          userId: meta.userId,
        });
      }
    }
  });

  ws.on('close', () => {
    clearTimeout(authTimer);
    if (!meta) return;
    clients.delete(meta);
    const prev = onlineUsers.get(meta.userId) || 1;
    if (prev <= 1) {
      onlineUsers.delete(meta.userId);
      broadcastPresence(meta.userId, false);
    } else {
      onlineUsers.set(meta.userId, prev - 1);
    }
  });
});

// --- Frontend Dev/Prod Mounting ---
async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Relay server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Relay server:', err);
  process.exit(1);
});
