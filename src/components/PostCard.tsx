import React, { useEffect, useState } from 'react';
import {
  Heart,
  MessageCircle,
  Bookmark,
  Sparkles,
  Trash2,
  Pencil,
  Check,
  X,
  Send,
  Lock,
  Loader2,
  ImageOff,
} from 'lucide-react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import { CommentItem, PostItem, UserPublic } from '@/src/types/relay';
import { Avatar } from './Avatar';
import {
  addComment,
  deletePost,
  removeComment,
  togglePostBookmark,
  togglePostLike,
  updatePost,
} from '@/src/lib/firestoreActions';
import { aiSummarizeThread } from '@/src/lib/api';
import { formatRelativeTime, sanitizeSafeUrl } from '@/src/lib/validation';
import { useToast } from '@/src/context/ToastContext';

interface PostCardProps {
  post: PostItem;
  currentUser: UserPublic;
  liked: boolean;
  bookmarked: boolean;
  onLikeChange: (postId: string, next: boolean) => void;
  onBookmarkChange: (postId: string, next: boolean) => void;
  onSelectAuthor: (userId: string) => void;
  onSelectTag?: (tag: string) => void;
  defaultExpandComments?: boolean;
}

export function PostCard({
  post,
  currentUser,
  liked,
  bookmarked,
  onLikeChange,
  onBookmarkChange,
  onSelectAuthor,
  onSelectTag,
  defaultExpandComments = false,
}: PostCardProps) {
  const { pushToast } = useToast();
  const isAuthor = post.authorId === currentUser.userId;

  const [mediaFailed, setMediaFailed] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(defaultExpandComments);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);

  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(post.content);
  const [editTags, setEditTags] = useState(post.tags.join(', '));
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryData, setSummaryData] = useState<{ summary: string; takeaways: string[] } | null>(null);

  const [busyLike, setBusyLike] = useState(false);
  const [busyBookmark, setBusyBookmark] = useState(false);

  useEffect(() => {
    if (!commentsOpen) return;
    const path = `posts/${post.postId}/comments`;
    const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setComments(snap.docs.map((d) => d.data() as CommentItem));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );
    return unsub;
  }, [commentsOpen, post.postId]);

  const handleLike = async () => {
    if (busyLike) return;
    setBusyLike(true);
    try {
      const next = await togglePostLike({ post, actor: currentUser, currentlyLiked: liked });
      onLikeChange(post.postId, next);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update like.', 'error');
    } finally {
      setBusyLike(false);
    }
  };

  const handleBookmark = async () => {
    if (busyBookmark) return;
    setBusyBookmark(true);
    try {
      const next = await togglePostBookmark({
        post,
        actor: currentUser,
        currentlyBookmarked: bookmarked,
      });
      onBookmarkChange(post.postId, next);
      pushToast(next ? 'Saved to bookmarks' : 'Removed from bookmarks', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update bookmark.', 'error');
    } finally {
      setBusyBookmark(false);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || submittingComment) return;
    setSubmittingComment(true);
    try {
      await addComment({ post, author: currentUser, content: commentText });
      setCommentText('');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not post comment.', 'error');
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await removeComment(post.postId, commentId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not delete comment.', 'error');
    }
  };

  const handleSaveEdit = async () => {
    if (savingEdit) return;
    setSavingEdit(true);
    try {
      await updatePost({
        postId: post.postId,
        author: currentUser,
        content: editDraft,
        mediaUrl: post.mediaUrl,
        mediaType: post.mediaType,
        visibility: post.visibility,
        tags: editTags.split(/[,\s]+/).filter(Boolean),
      });
      setEditing(false);
      pushToast('Post updated', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to update post.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeletePost = async () => {
    try {
      await deletePost(post.postId, post.authorId);
      pushToast('Post deleted', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to delete post.', 'error');
    }
  };

  const handleAiSummary = async () => {
    if (summaryOpen && summaryData) {
      setSummaryOpen(false);
      return;
    }
    setSummaryOpen(true);
    if (summaryData) return;
    setSummaryLoading(true);
    try {
      const result = await aiSummarizeThread({
        postContent: post.content || `${post.mediaType} post`,
        comments: comments.map((c) => `${c.authorName}: ${c.content}`),
      });
      setSummaryData(result);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'AI summary unavailable.', 'error');
      setSummaryOpen(false);
    } finally {
      setSummaryLoading(false);
    }
  };

  const safeMedia = sanitizeSafeUrl(post.mediaUrl, true);
  const createdDate = post.createdAt ? post.createdAt.toDate() : null;

  return (
    <article className="border-b border-slate-200 dark:border-[#1E232E] px-4 py-5 sm:px-6 transition-colors hover:bg-slate-50/60 dark:hover:bg-[#101319]">
      <div className="flex gap-3.5">
        <button
          type="button"
          onClick={() => onSelectAuthor(post.authorId)}
          className="shrink-0 self-start rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
        >
          <Avatar src={post.authorAvatarUrl} name={post.authorName} size="md" />
        </button>

        <div className="min-w-0 flex-1">
          {/* Header metadata line (zero pills!) */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm min-w-0">
              <button
                type="button"
                onClick={() => onSelectAuthor(post.authorId)}
                className="font-semibold text-slate-900 dark:text-slate-100 hover:underline truncate"
              >
                {post.authorName}
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                @{post.authorHandle}
              </span>
              <span aria-hidden="true" className="text-xs text-slate-400">
                ·
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                {formatRelativeTime(createdDate)}
              </span>
              {post.visibility === 'private' && (
                <>
                  <span aria-hidden="true" className="text-xs text-slate-400">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                    <Lock className="h-3 w-3" />
                    Private
                  </span>
                </>
              )}
            </div>

            {isAuthor && !editing && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setEditDraft(post.content);
                    setEditTags(post.tags.join(', '));
                    setEditing(true);
                  }}
                  title="Edit post"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/60 dark:hover:bg-[#1B202A] hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                {confirmDelete ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleDeletePost}
                      className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700 whitespace-nowrap"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-md px-1.5 py-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    title="Delete post"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Body or Inline Edit */}
          {editing ? (
            <div className="mt-2.5 space-y-2.5">
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value.slice(0, 5000))}
                rows={4}
                className="w-full rounded-lg border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#141820] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
              />
              <input
                type="text"
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                placeholder="Tags (comma-separated)"
                className="w-full rounded-lg border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#141820] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={handleSaveEdit}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  {savingEdit ? 'Saving…' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              {post.content && (
                <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-slate-800 dark:text-slate-200 max-w-[70ch]">
                  {post.content}
                </p>
              )}

              {safeMedia && post.mediaType !== 'none' && (
                <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-[#242934] bg-slate-100 dark:bg-[#141820]">
                  {mediaFailed ? (
                    <div className="flex h-44 flex-col items-center justify-center gap-2 text-slate-400">
                      <ImageOff className="h-6 w-6" />
                      <span className="text-xs">Media unavailable</span>
                    </div>
                  ) : post.mediaType === 'video' ? (
                    <video
                      src={safeMedia}
                      controls
                      preload="metadata"
                      playsInline
                      onError={() => setMediaFailed(true)}
                      className="max-h-[460px] w-full bg-black object-contain"
                    />
                  ) : (
                    <img
                      src={safeMedia}
                      alt={post.content ? post.content.slice(0, 80) : 'Post media'}
                      referrerPolicy="no-referrer"
                      onError={() => setMediaFailed(true)}
                      className="max-h-[460px] w-full object-cover"
                    />
                  )}
                </div>
              )}

              {post.tags.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#2563EB] dark:text-[#60A5FA]">
                  {post.tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onSelectTag?.(tag)}
                      className="hover:underline"
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {/* Opt-in AI Summary Box */}
          {summaryOpen && (
            <div className="mt-3 rounded-xl border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#12151B] p-4 text-sm">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#3B82F6]" />
                  AI Summary
                </span>
                <button
                  type="button"
                  onClick={() => setSummaryOpen(false)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {summaryLoading ? (
                <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Synthesizing post and discussion…
                </div>
              ) : summaryData ? (
                <div className="mt-2 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  <p>{summaryData.summary}</p>
                  {summaryData.takeaways.length > 0 && (
                    <ul className="list-disc pl-4 space-y-1 text-slate-500 dark:text-slate-400">
                      {summaryData.takeaways.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Action bar */}
          <div className="mt-3.5 flex flex-wrap items-center gap-5 text-xs font-medium text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={handleLike}
              disabled={busyLike}
              className={`inline-flex items-center gap-1.5 py-1 transition-colors tabular-nums ${
                liked
                  ? 'text-red-600 dark:text-red-400'
                  : 'hover:text-red-600 dark:hover:text-red-400'
              }`}
              aria-label={liked ? 'Unlike post' : 'Like post'}
            >
              <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
              <span>{Math.max(0, post.likesCount)}</span>
            </button>

            <button
              type="button"
              onClick={() => setCommentsOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 py-1 transition-colors tabular-nums ${
                commentsOpen
                  ? 'text-[#2563EB] dark:text-[#60A5FA]'
                  : 'hover:text-[#2563EB] dark:hover:text-[#60A5FA]'
              }`}
              aria-label="Toggle comments"
            >
              <MessageCircle className="h-4 w-4" />
              <span>{Math.max(0, post.commentsCount)}</span>
            </button>

            <button
              type="button"
              onClick={handleBookmark}
              disabled={busyBookmark}
              className={`inline-flex items-center gap-1.5 py-1 transition-colors tabular-nums ${
                bookmarked
                  ? 'text-[#2563EB] dark:text-[#60A5FA]'
                  : 'hover:text-[#2563EB] dark:hover:text-[#60A5FA]'
              }`}
              aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark post'}
            >
              <Bookmark className={`h-4 w-4 ${bookmarked ? 'fill-current' : ''}`} />
              <span>{Math.max(0, post.bookmarksCount)}</span>
            </button>

            <button
              type="button"
              onClick={handleAiSummary}
              className="inline-flex items-center gap-1.5 py-1 hover:text-[#2563EB] dark:hover:text-[#60A5FA] transition-colors whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Summarize</span>
            </button>
          </div>

          {/* Expandable Comments Section */}
          {commentsOpen && (
            <div className="mt-4 border-t border-slate-100 dark:border-[#1B202A] pt-4 space-y-4">
              {comments.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  No comments yet. Start the conversation.
                </p>
              ) : (
                <div className="space-y-3">
                  {comments.map((cmt) => {
                    const canDelete =
                      cmt.authorId === currentUser.userId || isAuthor;
                    return (
                      <div key={cmt.commentId} className="flex gap-2.5 group">
                        <button
                          type="button"
                          onClick={() => onSelectAuthor(cmt.authorId)}
                          className="shrink-0 self-start"
                        >
                          <Avatar src={cmt.authorAvatarUrl} name={cmt.authorName} size="xs" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-xs min-w-0">
                              <button
                                type="button"
                                onClick={() => onSelectAuthor(cmt.authorId)}
                                className="font-semibold text-slate-900 dark:text-slate-100 hover:underline truncate"
                              >
                                {cmt.authorName}
                              </button>
                              <span className="text-slate-400 truncate">@{cmt.authorHandle}</span>
                              <span aria-hidden="true" className="text-slate-400">
                                ·
                              </span>
                              <span className="text-slate-400 tabular-nums whitespace-nowrap">
                                {formatRelativeTime(cmt.createdAt?.toDate())}
                              </span>
                            </div>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteComment(cmt.commentId)}
                                className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-slate-400 hover:text-red-500 transition-opacity"
                                aria-label="Delete comment"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
                            {cmt.content}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <form onSubmit={handleSubmitComment} className="flex items-center gap-2.5">
                <Avatar src={currentUser.avatarUrl} name={currentUser.displayName} size="xs" />
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value.slice(0, 1500))}
                  placeholder="Write a comment..."
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!commentText.trim() || submittingComment}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-40 transition-colors"
                  aria-label="Send comment"
                >
                  {submittingComment ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
