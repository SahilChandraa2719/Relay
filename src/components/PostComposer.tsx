import React, { useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Video,
  Link2,
  Sparkles,
  X,
  Globe,
  Lock,
  Loader2,
  Send,
  Hash,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { UserPublic } from '@/src/types/relay';
import { aiComposeAssist, uploadMediaFile } from '@/src/lib/api';
import { createPost } from '@/src/lib/firestoreActions';
import { normalizeTags, sanitizeSafeUrl } from '@/src/lib/validation';
import { useToast } from '@/src/context/ToastContext';

interface PostComposerProps {
  profile: UserPublic;
  onPostCreated?: (postId: string) => void;
}

export function PostComposer({ profile, onPostCreated }: PostComposerProps) {
  const { pushToast } = useToast();
  const [content, setContent] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaType, setMediaType] = useState<'none' | 'image' | 'video'>('none');
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [aiLoading, setAiLoading] = useState<string | null>(null);
  const [showAiBar, setShowAiBar] = useState(false);

  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const handleFileUpload = async (file: File | undefined, expected: 'image' | 'video') => {
    if (!file) return;
    setUploading(true);
    try {
      const result = await uploadMediaFile(file);
      setMediaUrl(result.url);
      setMediaType(result.mediaType || expected);
      setShowUrlInput(false);
      pushToast(`${expected === 'image' ? 'Image' : 'Video'} attached`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const applyExternalUrl = () => {
    const safe = sanitizeSafeUrl(urlDraft, false);
    if (!safe) {
      pushToast('Enter a valid https:// image or video URL.', 'error');
      return;
    }
    const isVideo = /\.(mp4|webm|mov)(\?.*)?$/i.test(safe);
    setMediaUrl(safe);
    setMediaType(isVideo ? 'video' : 'image');
    setShowUrlInput(false);
    setUrlDraft('');
  };

  const handleAddTags = () => {
    if (!tagInput.trim()) return;
    const merged = normalizeTags([...tags, ...normalizeTags(tagInput)]);
    setTags(merged);
    setTagInput('');
  };

  const handleAiAssist = async (mode: 'polish' | 'concise' | 'expand' | 'tags' | 'caption') => {
    setAiLoading(mode);
    try {
      const res = await aiComposeAssist({
        draft: content,
        mode,
        mediaType,
      });
      if (mode === 'tags' && res.tags) {
        setTags(normalizeTags([...tags, ...res.tags]));
        pushToast('Topic tags suggested', 'success');
      } else if (res.text) {
        setContent(res.text);
        pushToast('Draft updated with AI assist', 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'AI assist unavailable.', 'error');
    } finally {
      setAiLoading(null);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!content.trim() && !mediaUrl) || publishing || uploading) return;
    setPublishing(true);
    try {
      const extraTags = tagInput.trim() ? normalizeTags(tagInput) : [];
      const postId = await createPost({
        author: profile,
        content,
        mediaUrl,
        mediaType,
        visibility,
        tags: normalizeTags([...tags, ...extraTags]),
      });
      setContent('');
      setMediaUrl('');
      setMediaType('none');
      setTags([]);
      setTagInput('');
      setShowAiBar(false);
      setVisibility('public');
      pushToast('Post published', 'success');
      onPostCreated?.(postId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to publish post.', 'error');
    } finally {
      setPublishing(false);
    }
  };

  const canPublish = (content.trim().length > 0 || mediaUrl.length > 0) && !uploading && !publishing;

  return (
    <form
      onSubmit={handlePublish}
      className="border-b border-slate-200 dark:border-[#1E232E] px-4 py-5 sm:px-6"
    >
      <div className="flex gap-3.5">
        <Avatar src={profile.avatarUrl} name={profile.displayName} size="md" className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value.slice(0, 5000))}
            rows={3}
            placeholder="Share a thought, photo, video, or update..."
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />

          {/* Attached media preview */}
          {mediaUrl && (
            <div className="relative mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-[#242934] bg-slate-100 dark:bg-[#141820]">
              {mediaType === 'video' ? (
                <video
                  src={mediaUrl}
                  controls
                  preload="metadata"
                  playsInline
                  className="max-h-80 w-full bg-black object-contain"
                />
              ) : (
                <img
                  src={mediaUrl}
                  alt="Attached media preview"
                  referrerPolicy="no-referrer"
                  className="max-h-80 w-full object-cover"
                />
              )}
              <button
                type="button"
                onClick={() => {
                  setMediaUrl('');
                  setMediaType('none');
                }}
                aria-label="Remove attached media"
                className="absolute right-2.5 top-2.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/90 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* External media URL input */}
          {showUrlInput && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#12151B] p-2">
              <input
                type="url"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder="https://example.com/photo.jpg or clip.mp4"
                className="min-w-0 flex-1 bg-transparent px-2 py-1 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={applyExternalUrl}
                className="rounded-md bg-slate-900 dark:bg-white px-3 py-1.5 text-xs font-medium text-white dark:text-slate-900 whitespace-nowrap"
              >
                Attach
              </button>
              <button
                type="button"
                onClick={() => setShowUrlInput(false)}
                className="rounded-md px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
              >
                Cancel
              </button>
            </div>
          )}

          {/* Tags row */}
          {(tags.length > 0 || tagInput.length > 0) && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
              {tags.map((tag) => (
                <span key={tag} className="inline-flex items-center gap-1">
                  <span>#{tag}</span>
                  <button
                    type="button"
                    onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                    className="text-slate-400 hover:text-red-500"
                    aria-label={`Remove tag ${tag}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Optional AI writing bar */}
          {showAiBar && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#12151B] p-2">
              <span className="px-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                AI assist:
              </span>
              {(
                [
                  ['polish', 'Polish'],
                  ['concise', 'Shorten'],
                  ['expand', 'Expand'],
                  ['caption', 'Caption'],
                  ['tags', 'Suggest tags'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  disabled={aiLoading !== null}
                  onClick={() => handleAiAssist(mode)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563EB] dark:hover:border-[#3B82F6] disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  {aiLoading === mode && <Loader2 className="h-3 w-3 animate-spin" />}
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* Hidden file pickers */}
          <input
            ref={imageInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              void handleFileUpload(e.target.files?.[0], 'image');
              e.target.value = '';
            }}
          />
          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime"
            className="hidden"
            onChange={(e) => {
              void handleFileUpload(e.target.files?.[0], 'video');
              e.target.value = '';
            }}
          />

          {/* Toolbar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-[#1B202A] pt-3">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                disabled={uploading}
                onClick={() => imageInputRef.current?.click()}
                title="Attach image"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#181C24] hover:text-[#2563EB] dark:hover:text-[#3B82F6] transition-colors"
              >
                <ImageIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => videoInputRef.current?.click()}
                title="Attach video"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#181C24] hover:text-[#2563EB] dark:hover:text-[#3B82F6] transition-colors"
              >
                <Video className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowUrlInput((s) => !s)}
                title="Attach media URL"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#181C24] hover:text-[#2563EB] dark:hover:text-[#3B82F6] transition-colors"
              >
                <Link2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowAiBar((s) => !s)}
                title="AI writing assistant"
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showAiBar
                    ? 'bg-[#2563EB]/10 text-[#2563EB] dark:bg-[#3B82F6]/15 dark:text-[#60A5FA]'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#181C24] hover:text-[#2563EB] dark:hover:text-[#3B82F6]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>AI Assist</span>
              </button>
              <div className="hidden sm:flex items-center gap-1 ml-1 pl-2 border-l border-slate-200 dark:border-[#242934]">
                <Hash className="h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleAddTags();
                    }
                  }}
                  onBlur={handleAddTags}
                  placeholder="Add tags"
                  className="w-24 bg-transparent text-xs text-slate-700 dark:text-slate-300 placeholder:text-slate-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setVisibility((v) => (v === 'public' ? 'private' : 'public'))}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#181C24] transition-colors whitespace-nowrap"
              >
                {visibility === 'public' ? (
                  <>
                    <Globe className="h-3.5 w-3.5" />
                    Public
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    Private
                  </>
                )}
              </button>
              <span className="hidden sm:inline text-xs font-mono text-slate-400 tabular-nums">
                {content.length}/5000
              </span>
              <button
                type="submit"
                disabled={!canPublish}
                className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                {publishing || uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {uploading ? 'Uploading…' : publishing ? 'Posting…' : 'Post'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
