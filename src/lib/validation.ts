export function sanitizeSafeUrl(url: string, allowRelativeMedia = false): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (allowRelativeMedia && /^\/(api\/media|src\/assets\/images)\/[a-zA-Z0-9_\-.]+$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function normalizeHandle(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_.\-]/g, '')
    .slice(0, 32);
  if (cleaned.length < 2) {
    return `user_${Math.random().toString(36).slice(2, 7)}`;
  }
  return cleaned;
}

export function normalizeTags(input: string | string[]): string[] {
  const list = Array.isArray(input) ? input : input.split(/[,\s]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const tag = item
      .toLowerCase()
      .replace(/^#+/, '')
      .replace(/[^a-z0-9\-]/g, '')
      .slice(0, 32);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
      if (out.length >= 8) break;
    }
  }
  return out;
}

export function makeSafeId(prefix = 'id'): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${raw}`.slice(0, 120);
}

export function makeConversationId(uidA: string, uidB: string): string {
  const [first, second] = [uidA, uidB].sort();
  return `${first}__${second}`;
}

export function makeFollowId(followerId: string, followingId: string): string {
  return `${followerId}_${followingId}`;
}

export function formatRelativeTime(dateInput: Date | number | null | undefined): string {
  if (!dateInput) return 'just now';
  const ts = typeof dateInput === 'number' ? dateInput : dateInput.getTime();
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d`;
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatNumberCompact(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'R';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
