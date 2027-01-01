import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Home,
  MessageSquare,
  Bell,
  Sparkles,
  LayoutDashboard,
  User as UserIcon,
  Sun,
  Moon,
  LogOut,
  Search,
  Lock,
  X,
  Loader2,
  UserPlus,
  UserCheck,
} from 'lucide-react';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import {
  FollowEdge,
  NavSection,
  NotificationItem,
  PostItem,
  UserPublic,
} from '@/src/types/relay';
import { AuthProvider, useAuth } from '@/src/context/AuthContext';
import { ThemeProvider, useTheme } from '@/src/context/ThemeContext';
import { ToastProvider, useToast } from '@/src/context/ToastContext';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { SignInScreen } from '@/src/components/SignInScreen';
import { Avatar } from '@/src/components/Avatar';
import { PostComposer } from '@/src/components/PostComposer';
import { PostCard } from '@/src/components/PostCard';
import { MessagesView } from '@/src/components/MessagesView';
import { NotificationsView } from '@/src/components/NotificationsView';
import { AiStudioView } from '@/src/components/AiStudioView';
import { DashboardView } from '@/src/components/DashboardView';
import { ProfileView } from '@/src/components/ProfileView';
import { useRealtimePresence } from '@/src/hooks/useRealtimePresence';
import { createPost, toggleFollowUser } from '@/src/lib/firestoreActions';

function sortByCreatedDesc<T extends { createdAt: { toMillis?: () => number } | null }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return tb - ta;
  });
}

function RelayShell() {
  const {
    authReady,
    firebaseUser,
    profile,
    privateSettings,
    localFingerprint,
    keyMismatch,
    signOutUser,
    updatePublicProfile,
    updatePrivateSettings,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { pushToast } = useToast();
  const {
    onlineUserIds,
    typingByConversation,
    joinConversation,
    leaveConversation,
    sendTyping,
  } = useRealtimePresence(firebaseUser?.uid);

  const [section, setSection] = useState<NavSection>('feed');
  const [viewedProfileId, setViewedProfileId] = useState<string | null>(null);
  const [messagePeerId, setMessagePeerId] = useState<string | null>(null);

  const [publicPosts, setPublicPosts] = useState<PostItem[]>([]);
  const [myPosts, setMyPosts] = useState<PostItem[]>([]);
  const [members, setMembers] = useState<UserPublic[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set());
  const [bookmarkedPostIds, setBookmarkedPostIds] = useState<Set<string>>(new Set());
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [loadingData, setLoadingData] = useState(true);

  const [feedFilter, setFeedFilter] = useState<'all' | 'following' | 'media'>('all');
  const [feedSearch, setFeedSearch] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [focusedPostId, setFocusedPostId] = useState<string | null>(null);

  const [aiDraftModal, setAiDraftModal] = useState<string | null>(null);
  const [aiDraftPublishing, setAiDraftPublishing] = useState(false);

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const initialNotifsLoadedRef = useRef(false);

  const uid = firebaseUser?.uid;

  // Real-time listeners (strictly bounded, scoped to satisfy firestore.rules, no missing composite indexes)
  useEffect(() => {
    if (!authReady || !uid) {
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    initialNotifsLoadedRef.current = false;
    seenNotifIdsRef.current.clear();

    const unsubs: Array<() => void> = [];

    // 1. Public posts feed
    const pubPostsQ = query(
      collection(db, 'posts'),
      where('visibility', '==', 'public'),
      limit(60)
    );
    unsubs.push(
      onSnapshot(
        pubPostsQ,
        (snap) => {
          const items = snap.docs.map((d) => d.data() as PostItem);
          setPublicPosts(sortByCreatedDesc(items));
          setLoadingData(false);
        },
        (err) => {
          setLoadingData(false);
          handleFirestoreError(err, OperationType.LIST, 'posts');
        }
      )
    );

    // 2. Current user's own posts (includes private posts)
    const myPostsQ = query(
      collection(db, 'posts'),
      where('authorId', '==', uid),
      limit(60)
    );
    unsubs.push(
      onSnapshot(
        myPostsQ,
        (snap) => {
          const items = snap.docs.map((d) => d.data() as PostItem);
          setMyPosts(sortByCreatedDesc(items));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'posts')
      )
    );

    // 3. Discoverable real members (NO fake users!)
    const membersQ = query(
      collection(db, 'users_public'),
      where('isDiscoverable', '==', true),
      limit(50)
    );
    unsubs.push(
      onSnapshot(
        membersQ,
        (snap) => {
          setMembers(snap.docs.map((d) => d.data() as UserPublic));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'users_public')
      )
    );

    // 4. Real-time recipient-scoped notifications
    const notifQ = query(
      collection(db, 'notifications'),
      where('recipientId', '==', uid),
      limit(50)
    );
    unsubs.push(
      onSnapshot(
        notifQ,
        (snap) => {
          const list = sortByCreatedDesc(
            snap.docs.map((d) => d.data() as NotificationItem)
          );
          if (initialNotifsLoadedRef.current) {
            for (const item of list) {
              if (!item.read && !seenNotifIdsRef.current.has(item.notificationId)) {
                pushToast(
                  `${item.actorName}: ${
                    item.type === 'like'
                      ? 'liked your post'
                      : item.type === 'comment'
                      ? 'commented on your post'
                      : item.type === 'follow'
                      ? 'started following you'
                      : 'sent an encrypted message'
                  }`,
                  'info'
                );
              }
            }
          }
          for (const item of list) seenNotifIdsRef.current.add(item.notificationId);
          initialNotifsLoadedRef.current = true;
          setNotifications(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
      )
    );

    // 5. One-time loads for likes_index, bookmarks_index, and follows
    void (async () => {
      try {
        const [likesSnap, bmSnap, followsSnap] = await Promise.all([
          getDocs(query(collection(db, 'likes_index', uid, 'items'), limit(200))),
          getDocs(query(collection(db, 'bookmarks_index', uid, 'items'), limit(200))),
          getDocs(query(collection(db, 'follows'), where('followerId', '==', uid), limit(200))),
        ]);
        setLikedPostIds(new Set(likesSnap.docs.map((d) => d.id)));
        setBookmarkedPostIds(new Set(bmSnap.docs.map((d) => d.id)));
        setFollowingIds(
          new Set(followsSnap.docs.map((d) => (d.data() as FollowEdge).followingId))
        );
      } catch (err) {
        console.warn('Secondary index fetch failed:', err);
      }
    })();

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid, pushToast]);

  // Merge public posts and user's own private posts idempotently
  const allAccessiblePosts = useMemo(() => {
    const map = new Map<string, PostItem>();
    for (const p of publicPosts) map.set(p.postId, p);
    for (const p of myPosts) map.set(p.postId, p);
    return sortByCreatedDesc(Array.from(map.values()));
  }, [publicPosts, myPosts]);

  // Real tags derived exclusively from actual posts
  const trendingTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of publicPosts) {
      for (const t of p.tags) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [publicPosts]);

  const filteredFeedPosts = useMemo(() => {
    let list = publicPosts;
    if (focusedPostId) {
      const target = allAccessiblePosts.find((p) => p.postId === focusedPostId);
      return target ? [target] : [];
    }
    if (feedFilter === 'following') {
      list = list.filter((p) => p.authorId === uid || followingIds.has(p.authorId));
    } else if (feedFilter === 'media') {
      list = list.filter((p) => p.mediaType !== 'none');
    }
    if (selectedTag) {
      list = list.filter((p) => p.tags.includes(selectedTag));
    }
    const q = feedSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (p) =>
          p.content.toLowerCase().includes(q) ||
          p.authorName.toLowerCase().includes(q) ||
          p.authorHandle.toLowerCase().includes(q) ||
          p.tags.some((t) => t.includes(q))
      );
    }
    return list;
  }, [publicPosts, allAccessiblePosts, feedFilter, feedSearch, focusedPostId, followingIds, selectedTag, uid]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const memberById = useMemo(() => {
    const map = new Map<string, UserPublic>();
    if (profile) map.set(profile.userId, profile);
    for (const m of members) map.set(m.userId, m);
    return map;
  }, [members, profile]);

  const viewedProfile = useMemo(() => {
    if (!viewedProfileId || viewedProfileId === profile?.userId) return profile;
    return memberById.get(viewedProfileId) || profile;
  }, [viewedProfileId, memberById, profile]);

  const handleOpenProfile = (userId: string) => {
    setViewedProfileId(userId);
    setFocusedPostId(null);
    setSection('profile');
  };

  const handleOpenMessageUser = (userId: string) => {
    setMessagePeerId(userId);
    setSection('messages');
  };

  const handleOpenNotification = (item: NotificationItem) => {
    if (item.type === 'follow') {
      handleOpenProfile(item.actorId);
    } else if (item.type === 'message') {
      handleOpenMessageUser(item.actorId);
    } else {
      setFocusedPostId(item.targetId);
      setSection('feed');
    }
  };

  const handleLikeChange = (postId: string, next: boolean) => {
    setLikedPostIds((prev) => {
      const s = new Set(prev);
      if (next) s.add(postId);
      else s.delete(postId);
      return s;
    });
  };

  const handleBookmarkChange = (postId: string, next: boolean) => {
    setBookmarkedPostIds((prev) => {
      const s = new Set(prev);
      if (next) s.add(postId);
      else s.delete(postId);
      return s;
    });
  };

  const handleFollowChange = (targetUserId: string, next: boolean) => {
    setFollowingIds((prev) => {
      const s = new Set(prev);
      if (next) s.add(targetUserId);
      else s.delete(targetUserId);
      return s;
    });
  };

  const handleQuickFollow = async (target: UserPublic) => {
    if (!profile) return;
    const isCurrentlyFollowing = followingIds.has(target.userId);
    try {
      const next = await toggleFollowUser({
        actor: profile,
        target,
        currentlyFollowing: isCurrentlyFollowing,
      });
      handleFollowChange(target.userId, next);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Follow action failed.', 'error');
    }
  };

  const handlePublishAiDraft = async () => {
    if (!profile || !aiDraftModal?.trim() || aiDraftPublishing) return;
    setAiDraftPublishing(true);
    try {
      await createPost({
        author: profile,
        content: aiDraftModal,
        mediaUrl: '',
        mediaType: 'none',
        visibility: 'public',
        tags: [],
      });
      setAiDraftModal(null);
      setSection('feed');
      setFocusedPostId(null);
      pushToast('AI draft published to feed', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not publish draft.', 'error');
    } finally {
      setAiDraftPublishing(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F9FB] dark:bg-[#0B0D11]">
        <Loader2 className="h-6 w-6 animate-spin text-[#2563EB] dark:text-[#3B82F6]" />
      </div>
    );
  }

  if (!firebaseUser || !profile) {
    return <SignInScreen />;
  }

  const navItems: Array<{
    id: NavSection;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'feed', label: 'Feed', Icon: Home },
    { id: 'messages', label: 'Messages', Icon: MessageSquare },
    { id: 'notifications', label: 'Alerts', Icon: Bell, badge: unreadNotifCount },
    { id: 'ai', label: 'AI Studio', Icon: Sparkles },
    { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
    { id: 'profile', label: 'Profile', Icon: UserIcon },
  ];

  const otherMembers = members.filter((m) => m.userId !== profile.userId);

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-[#0F172A] dark:bg-[#0B0D11] dark:text-[#F1F5F9] flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:sticky lg:top-0 lg:h-screen border-r border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#0E1117] px-4 py-6 justify-between">
        <div>
          <button
            type="button"
            onClick={() => {
              setFocusedPostId(null);
              setSection('feed');
            }}
            className="px-3 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap"
          >
            Relay
          </button>

          <nav aria-label="Primary navigation" className="mt-8 space-y-1">
            {navItems.map(({ id, label, Icon, badge }) => {
              const active = section === id && (id !== 'profile' || viewedProfileId === null || viewedProfileId === profile.userId);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    if (id === 'profile') setViewedProfileId(profile.userId);
                    if (id === 'feed') setFocusedPostId(null);
                    setSection(id);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-100 text-slate-900 dark:bg-[#181C24] dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#141820] hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-3">
                    <Icon className="h-[18px] w-[18px] shrink-0" />
                    <span>{label}</span>
                  </span>
                  {badge && badge > 0 ? (
                    <span className="font-mono text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] tabular-nums">
                      {badge > 99 ? '99+' : badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="mt-8 px-3">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex w-full items-center gap-3 rounded-lg border border-slate-200 dark:border-[#242934] px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#181C24] transition-colors whitespace-nowrap"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </button>
          </div>
        </div>

        {/* Bottom User Chip */}
        <div className="border-t border-slate-200 dark:border-[#1E232E] pt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleOpenProfile(profile.userId)}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left rounded-lg p-1 hover:bg-slate-50 dark:hover:bg-[#141820] transition-colors"
          >
            <Avatar src={profile.avatarUrl} name={profile.displayName} size="sm" />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {profile.displayName}
              </div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                @{profile.handle}
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => void signOutUser()}
            title="Sign out"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-[#181C24] hover:text-red-500 transition-colors"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar (compact, <= 56px) */}
      <header className="lg:hidden sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 dark:border-[#1E232E] bg-white/95 dark:bg-[#0E1117]/95 backdrop-blur-md px-4">
        <button
          type="button"
          onClick={() => {
            setFocusedPostId(null);
            setSection('feed');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap"
        >
          Relay
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181C24]"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => void signOutUser()}
            aria-label="Sign out"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:text-red-500"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="min-w-0 flex-1 pb-16 lg:pb-0">
        {section === 'feed' && (
          <div className="mx-auto flex max-w-6xl justify-center">
            {/* Center Feed Stream */}
            <div className="min-w-0 flex-1 max-w-2xl border-x border-slate-200 dark:border-[#1E232E] min-h-screen">
              <div className="sticky top-14 lg:top-0 z-10 border-b border-slate-200 dark:border-[#1E232E] bg-white/90 dark:bg-[#0B0D11]/90 backdrop-blur-md px-4 pt-4 pb-3 sm:px-6">
                <div className="flex items-center justify-between gap-4">
                  <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                    {focusedPostId ? 'Post thread' : 'Feed'}
                  </h1>
                  {focusedPostId ? (
                    <button
                      type="button"
                      onClick={() => setFocusedPostId(null)}
                      className="text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline"
                    >
                      Back to all posts
                    </button>
                  ) : (
                    <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-[#12151B] p-1">
                      {(
                        [
                          ['all', 'All'],
                          ['following', 'Following'],
                          ['media', 'Media'],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setFeedFilter(k)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                            feedFilter === k
                              ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1E232E] dark:text-white'
                              : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {selectedTag && (
                  <div className="mt-2.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Filtered by <strong className="text-[#2563EB] dark:text-[#60A5FA]">#{selectedTag}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedTag(null)}
                      className="inline-flex items-center gap-0.5 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {!focusedPostId && (
                <PostComposer
                  profile={profile}
                  onPostCreated={() => {
                    setFeedFilter('all');
                    setSelectedTag(null);
                  }}
                />
              )}

              {loadingData ? (
                <div className="space-y-6 p-6">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="animate-pulse flex gap-3.5">
                      <div className="h-10 w-10 rounded-full bg-slate-200 dark:bg-[#181C24]" />
                      <div className="flex-1 space-y-2.5">
                        <div className="h-3 w-40 rounded bg-slate-200 dark:bg-[#181C24]" />
                        <div className="h-3 w-full rounded bg-slate-200 dark:bg-[#181C24]" />
                        <div className="h-3 w-3/4 rounded bg-slate-200 dark:bg-[#181C24]" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredFeedPosts.length === 0 ? (
                <div className="px-6 py-20 text-center">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {feedSearch || selectedTag
                      ? 'No matching posts'
                      : feedFilter === 'following'
                      ? 'Your following stream is quiet'
                      : 'No posts yet'}
                  </h2>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {feedSearch || selectedTag
                      ? 'Try clearing your filter or search terms.'
                      : 'Share your first update, image, or video right above.'}
                  </p>
                </div>
              ) : (
                filteredFeedPosts.map((post) => (
                  <PostCard
                    key={post.postId}
                    post={post}
                    currentUser={profile}
                    liked={likedPostIds.has(post.postId)}
                    bookmarked={bookmarkedPostIds.has(post.postId)}
                    onLikeChange={handleLikeChange}
                    onBookmarkChange={handleBookmarkChange}
                    onSelectAuthor={handleOpenProfile}
                    onSelectTag={(t) => setSelectedTag(t)}
                    defaultExpandComments={focusedPostId === post.postId}
                  />
                ))
              )}
            </div>

            {/* Right Contextual Rail (desktop xl+) */}
            <aside className="hidden xl:block w-80 shrink-0 px-6 py-5 space-y-6">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={feedSearch}
                  onChange={(e) => setFeedSearch(e.target.value)}
                  placeholder="Search posts or tags…"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none"
                />
              </div>

              {/* Active Tags from real posts */}
              <div className="rounded-xl border border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#12151B] p-4">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Active topics
                </h2>
                {trendingTags.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Tags added to posts will appear here automatically.
                  </p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {trendingTags.map(([tag, count]) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
                        className={`text-xs transition-colors tabular-nums ${
                          selectedTag === tag
                            ? 'font-semibold text-[#2563EB] dark:text-[#60A5FA]'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        #{tag} <span className="text-slate-400">({count})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Real Members Directory (NO fake users!) */}
              <div className="rounded-xl border border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#12151B] p-4">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Members
                </h2>
                {otherMembers.length === 0 ? (
                  <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    No other members yet. Real accounts appear here as soon as people join Relay.
                  </p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {otherMembers.slice(0, 6).map((m) => {
                      const isFollowing = followingIds.has(m.userId);
                      return (
                        <div key={m.userId} className="flex items-center justify-between gap-2.5">
                          <button
                            type="button"
                            onClick={() => handleOpenProfile(m.userId)}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <Avatar
                              src={m.avatarUrl}
                              name={m.displayName}
                              size="sm"
                              online={onlineUserIds.has(m.userId)}
                            />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {m.displayName}
                              </div>
                              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                @{m.handle}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleQuickFollow(m)}
                            title={isFollowing ? 'Unfollow' : 'Follow'}
                            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                              isFollowing
                                ? 'border-slate-200 dark:border-[#242934] text-emerald-600 dark:text-emerald-400'
                                : 'border-slate-200 dark:border-[#242934] text-slate-600 dark:text-slate-300 hover:border-[#2563EB] hover:text-[#2563EB]'
                            }`}
                          >
                            {isFollowing ? (
                              <UserCheck className="h-3.5 w-3.5" />
                            ) : (
                              <UserPlus className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Quick Encrypted Vault CTA */}
              <button
                type="button"
                onClick={() => handleOpenMessageUser(profile.userId)}
                className="flex w-full items-center gap-3 rounded-xl border border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#12151B] p-4 text-left hover:border-[#2563EB] dark:hover:border-[#3B82F6] transition-colors"
              >
                <Lock className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Open Encrypted Vault
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Private ECDH P-384 notes
                  </div>
                </div>
              </button>
            </aside>
          </div>
        )}

        {section === 'messages' && (
          <MessagesView
            currentUser={profile}
            allMembers={members}
            initialPeerId={messagePeerId}
            onlineUserIds={onlineUserIds}
            typingByConversation={typingByConversation}
            onJoinConversation={joinConversation}
            onLeaveConversation={leaveConversation}
            onSendTyping={sendTyping}
            onSelectProfile={handleOpenProfile}
          />
        )}

        {section === 'notifications' && (
          <NotificationsView
            notifications={notifications}
            onOpenNotification={handleOpenNotification}
          />
        )}

        {section === 'ai' && (
          <AiStudioView onSendToComposer={(text) => setAiDraftModal(text)} />
        )}

        {section === 'dashboard' && (
          <DashboardView
            profile={profile}
            privateSettings={privateSettings}
            myPosts={myPosts}
            notifications={notifications}
            localFingerprint={localFingerprint}
            keyMismatch={keyMismatch}
            onUpdateDiscoverable={async (next) => {
              await updatePublicProfile({
                displayName: profile.displayName,
                handle: profile.handle,
                bio: profile.bio,
                location: profile.location,
                website: profile.website,
                avatarUrl: profile.avatarUrl,
                coverUrl: profile.coverUrl,
                isDiscoverable: next,
              });
            }}
            onUpdatePrivate={updatePrivateSettings}
            onOpenMessages={() => handleOpenMessageUser(profile.userId)}
            onOpenProfile={() => handleOpenProfile(profile.userId)}
            onSelectPostId={(postId) => {
              setFocusedPostId(postId);
              setSection('feed');
            }}
          />
        )}

        {section === 'profile' && viewedProfile && (
          <ProfileView
            profile={viewedProfile}
            currentUser={profile}
            allPosts={allAccessiblePosts}
            likedPostIds={likedPostIds}
            bookmarkedPostIds={bookmarkedPostIds}
            isFollowing={followingIds.has(viewedProfile.userId)}
            onLikeChange={handleLikeChange}
            onBookmarkChange={handleBookmarkChange}
            onFollowChange={handleFollowChange}
            onMessageUser={handleOpenMessageUser}
            onSelectAuthor={handleOpenProfile}
            onBack={
              viewedProfile.userId !== profile.userId
                ? () => setSection('feed')
                : undefined
            }
          />
        )}
      </main>

      {/* Mobile Bottom Thumb Navigation (<= 64px, fits within 15% sticky cap) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-20 flex h-16 items-center justify-around border-t border-slate-200 dark:border-[#1E232E] bg-white/95 dark:bg-[#0E1117]/95 backdrop-blur-md px-1"
      >
        {navItems.map(({ id, label, Icon, badge }) => {
          const active = section === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === 'profile') setViewedProfileId(profile.userId);
                if (id === 'feed') setFocusedPostId(null);
                setSection(id);
              }}
              aria-label={label}
              className={`relative flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[44px] rounded-lg px-2 transition-colors ${
                active
                  ? 'text-[#2563EB] dark:text-[#60A5FA]'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="text-[10px] font-medium whitespace-nowrap">{label}</span>
              {badge && badge > 0 ? (
                <span className="absolute right-1.5 top-1 font-mono text-[9px] font-bold text-[#2563EB] dark:text-[#60A5FA]">
                  {badge > 9 ? '9+' : badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* AI Draft -> Post Modal */}
      {aiDraftModal !== null && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Publish draft
              </h2>
              <button
                type="button"
                onClick={() => setAiDraftModal(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <textarea
              rows={6}
              value={aiDraftModal}
              onChange={(e) => setAiDraftModal(e.target.value.slice(0, 5000))}
              className="mt-4 w-full rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#0B0D11] p-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAiDraftModal(null)}
                className="rounded-lg px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={aiDraftPublishing || !aiDraftModal.trim()}
                onClick={() => void handlePublishAiDraft()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {aiDraftPublishing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Publish post
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <RelayShell />
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
