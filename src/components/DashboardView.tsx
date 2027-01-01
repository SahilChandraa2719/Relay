import { useMemo, useState } from 'react';
import {
  ShieldCheck,
  Lock,
  Trash2,
  Sun,
  Moon,
  ExternalLink,
  KeyRound,
  AlertTriangle,
} from 'lucide-react';
import { NotificationItem, PostItem, UserPrivate, UserPublic } from '@/src/types/relay';
import { deletePost } from '@/src/lib/firestoreActions';
import { formatRelativeTime } from '@/src/lib/validation';
import { useTheme } from '@/src/context/ThemeContext';
import { useToast } from '@/src/context/ToastContext';

interface DashboardViewProps {
  profile: UserPublic;
  privateSettings: UserPrivate | null;
  myPosts: PostItem[];
  notifications: NotificationItem[];
  localFingerprint: string;
  keyMismatch: boolean;
  onUpdateDiscoverable: (next: boolean) => Promise<void>;
  onUpdatePrivate: (
    updates: Partial<
      Pick<
        UserPrivate,
        'theme' | 'notifyLikes' | 'notifyComments' | 'notifyFollows' | 'notifyMessages'
      >
    >
  ) => Promise<void>;
  onOpenMessages: () => void;
  onOpenProfile: () => void;
  onSelectPostId: (postId: string) => void;
}

export function DashboardView({
  profile,
  privateSettings,
  myPosts,
  notifications,
  localFingerprint,
  keyMismatch,
  onUpdateDiscoverable,
  onUpdatePrivate,
  onOpenMessages,
  onOpenProfile,
  onSelectPostId,
}: DashboardViewProps) {
  const { theme, setTheme } = useTheme();
  const { pushToast } = useToast();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [savingPref, setSavingPref] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const totalLikes = myPosts.reduce((sum, p) => sum + Math.max(0, p.likesCount), 0);
    const totalComments = myPosts.reduce((sum, p) => sum + Math.max(0, p.commentsCount), 0);
    const totalBookmarks = myPosts.reduce((sum, p) => sum + Math.max(0, p.bookmarksCount), 0);
    const mediaPosts = myPosts.filter((p) => p.mediaType !== 'none').length;
    const unreadNotifs = notifications.filter((n) => !n.read).length;
    return { totalLikes, totalComments, totalBookmarks, mediaPosts, unreadNotifs };
  }, [myPosts, notifications]);

  // 7-day real activity chart from actual post timestamps
  const weeklyBars = useMemo(() => {
    const days: Array<{ label: string; key: string; posts: number; interactions: number }> = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(now.getDate() - i);
      days.push({
        label: d.toLocaleDateString('en-US', { weekday: 'short' }),
        key: d.toISOString().slice(0, 10),
        posts: 0,
        interactions: 0,
      });
    }
    const idx = new Map(days.map((d, i) => [d.key, i]));
    for (const post of myPosts) {
      const dt = post.createdAt?.toDate();
      if (!dt) continue;
      const key = dt.toISOString().slice(0, 10);
      const pos = idx.get(key);
      if (pos !== undefined) {
        days[pos].posts += 1;
        days[pos].interactions += Math.max(0, post.likesCount) + Math.max(0, post.commentsCount);
      }
    }
    const maxVal = Math.max(1, ...days.map((d) => Math.max(d.posts, d.interactions)));
    return { days, maxVal };
  }, [myPosts]);

  const handleToggleTheme = async (next: 'dark' | 'light') => {
    setTheme(next);
    try {
      await onUpdatePrivate({ theme: next });
    } catch {
      // local preference already applied
    }
  };

  const handleToggleSetting = async (
    key: 'notifyLikes' | 'notifyComments' | 'notifyFollows' | 'notifyMessages',
    next: boolean
  ) => {
    setSavingPref(key);
    try {
      await onUpdatePrivate({ [key]: next });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update setting.', 'error');
    } finally {
      setSavingPref(null);
    }
  };

  const handleToggleDiscoverable = async () => {
    setSavingPref('discoverable');
    try {
      await onUpdateDiscoverable(!profile.isDiscoverable);
      pushToast(
        !profile.isDiscoverable ? 'Profile is now discoverable' : 'Profile hidden from directory',
        'info'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update visibility.', 'error');
    } finally {
      setSavingPref(null);
    }
  };

  const handleDelete = async (postId: string) => {
    try {
      await deletePost(postId, profile.userId);
      setConfirmId(null);
      pushToast('Post deleted', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not delete post.', 'error');
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8 space-y-8">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-[#1E232E] pb-6">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Account Overview · @{profile.handle}
          </p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Dashboard
          </h1>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenProfile}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#181C24] transition-colors whitespace-nowrap"
          >
            View profile
          </button>
          <button
            type="button"
            onClick={onOpenMessages}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
          >
            <Lock className="h-3.5 w-3.5" />
            Encryption keys
          </button>
        </div>
      </header>

      {/* KPI Summary Strip — Single elevation, clean hairline dividers */}
      <section className="grid grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-[#1E232E] rounded-xl border border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#12151B]">
        {[
          { label: 'Published posts', value: myPosts.length },
          { label: 'Total likes', value: metrics.totalLikes },
          { label: 'Total comments', value: metrics.totalComments },
          { label: 'Followers', value: Math.max(0, profile.followersCount) },
          { label: 'Unread alerts', value: metrics.unreadNotifs },
        ].map((kpi) => (
          <div key={kpi.label} className="px-5 py-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {kpi.value}
            </div>
          </div>
        ))}
      </section>

      {/* Activity Chart + Privacy & Controls Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* 7-day real activity chart */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#12151B] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                7-day activity
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Posts published and engagement received across your real posts
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#2563EB] dark:bg-[#3B82F6]" />
                Posts
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-300 dark:bg-slate-600" />
                Likes &amp; comments
              </span>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-7 gap-3 items-end h-44">
            {weeklyBars.days.map((day) => {
              const postH = day.posts === 0 ? 4 : Math.max(12, Math.round((day.posts / weeklyBars.maxVal) * 100));
              const engH =
                day.interactions === 0
                  ? 4
                  : Math.max(12, Math.round((day.interactions / weeklyBars.maxVal) * 100));
              return (
                <div key={day.key} className="flex flex-col items-center h-full justify-end gap-2">
                  <div className="flex items-end justify-center gap-1.5 w-full flex-1 pt-4">
                    <div
                      title={`${day.posts} post(s)`}
                      style={{ height: `${postH}%` }}
                      className={`w-3 sm:w-4 rounded-t transition-all duration-300 ${
                        day.posts > 0
                          ? 'bg-[#2563EB] dark:bg-[#3B82F6]'
                          : 'bg-slate-100 dark:bg-[#1B202A]'
                      }`}
                    />
                    <div
                      title={`${day.interactions} interaction(s)`}
                      style={{ height: `${engH}%` }}
                      className={`w-3 sm:w-4 rounded-t transition-all duration-300 ${
                        day.interactions > 0
                          ? 'bg-slate-400 dark:bg-slate-500'
                          : 'bg-slate-100 dark:bg-[#1B202A]'
                      }`}
                    />
                  </div>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Security & Preferences Panel */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#12151B] p-6 space-y-5">
          <div className="flex items-center gap-2">
            {keyMismatch ? (
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            )}
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Privacy &amp; controls
            </h2>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#0B0D11] p-3 text-xs">
            <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5" />
                E2EE fingerprint
              </span>
              <span className={privateSettings?.keyBackupSaved ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                {privateSettings?.keyBackupSaved ? 'Backup saved' : 'No backup yet'}
              </span>
            </div>
            <div className="mt-1.5 font-mono text-[11px] text-slate-800 dark:text-slate-200 tabular-nums break-all">
              {localFingerprint || 'Initializing…'}
            </div>
          </div>

          {/* Appearance Switch */}
          <div className="flex items-center justify-between gap-4 text-sm">
            <span className="text-slate-700 dark:text-slate-300">Appearance</span>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-[#0B0D11] p-1">
              <button
                type="button"
                onClick={() => void handleToggleTheme('light')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  theme === 'light'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                Light
              </button>
              <button
                type="button"
                onClick={() => void handleToggleTheme('dark')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  theme === 'dark'
                    ? 'bg-[#1B202A] text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                Dark
              </button>
            </div>
          </div>

          {/* Privacy toggles */}
          <div className="divide-y divide-slate-100 dark:divide-[#1B202A] text-sm">
            <label className="flex items-center justify-between py-2.5 cursor-pointer">
              <span className="text-slate-700 dark:text-slate-300">Discoverable profile</span>
              <input
                type="checkbox"
                checked={profile.isDiscoverable}
                disabled={savingPref === 'discoverable'}
                onChange={() => void handleToggleDiscoverable()}
                className="h-4 w-4 accent-[#2563EB]"
              />
            </label>
            {(
              [
                ['notifyLikes', 'Like notifications'],
                ['notifyComments', 'Comment notifications'],
                ['notifyFollows', 'Follower notifications'],
                ['notifyMessages', 'Encrypted message alerts'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center justify-between py-2.5 cursor-pointer">
                <span className="text-slate-700 dark:text-slate-300">{label}</span>
                <input
                  type="checkbox"
                  checked={privateSettings ? privateSettings[key] : true}
                  disabled={savingPref === key}
                  onChange={(e) => void handleToggleSetting(key, e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* High-density Posts Performance Table */}
      <section className="rounded-xl border border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#12151B] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1E232E] px-5 py-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Your published posts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {myPosts.length} total · {metrics.mediaPosts} with images or video
            </p>
          </div>
        </div>

        {myPosts.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            You have not published any posts yet. Head to your Feed to share your first update.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-[#1E232E] bg-slate-50 dark:bg-[#0E1117] text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3">Post</th>
                  <th className="px-4 py-3 whitespace-nowrap">Type</th>
                  <th className="px-4 py-3 whitespace-nowrap">Visibility</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Likes</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Comments</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Saved</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Posted</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1B202A]">
                {myPosts.map((post) => (
                  <tr
                    key={post.postId}
                    className="hover:bg-slate-50 dark:hover:bg-[#161A23] transition-colors"
                  >
                    <td className="max-w-xs px-5 py-3">
                      <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {post.content || `${post.mediaType} post`}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 capitalize whitespace-nowrap">
                      {post.mediaType === 'none' ? 'Text' : post.mediaType}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 capitalize whitespace-nowrap">
                      {post.visibility}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {Math.max(0, post.likesCount)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {Math.max(0, post.commentsCount)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {Math.max(0, post.bookmarksCount)}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {formatRelativeTime(post.createdAt?.toDate())}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectPostId(post.postId)}
                          title="Open post"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/60 dark:hover:bg-[#242934] hover:text-slate-800 dark:hover:text-slate-200"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </button>
                        {confirmId === post.postId ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleDelete(post.postId)}
                              className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmId(null)}
                              className="text-[11px] text-slate-500"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmId(post.postId)}
                            title="Delete post"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
