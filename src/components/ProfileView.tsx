import React, { useMemo, useRef, useState } from 'react';
import {
  MapPin,
  Link as LinkIcon,
  Calendar,
  Pencil,
  Lock,
  UserPlus,
  UserCheck,
  Camera,
  X,
  Loader2,
  ArrowLeft,
  Film,
} from 'lucide-react';
import { DEFAULT_COVER_URL, PostItem, UserPublic } from '@/src/types/relay';
import { Avatar } from './Avatar';
import { PostCard } from './PostCard';
import { uploadMediaFile } from '@/src/lib/api';
import { sanitizeSafeUrl } from '@/src/lib/validation';
import { toggleFollowUser } from '@/src/lib/firestoreActions';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';

interface ProfileViewProps {
  profile: UserPublic;
  currentUser: UserPublic;
  allPosts: PostItem[];
  likedPostIds: Set<string>;
  bookmarkedPostIds: Set<string>;
  isFollowing: boolean;
  onLikeChange: (postId: string, next: boolean) => void;
  onBookmarkChange: (postId: string, next: boolean) => void;
  onFollowChange: (targetUserId: string, next: boolean) => void;
  onMessageUser: (targetUserId: string) => void;
  onSelectAuthor: (userId: string) => void;
  onBack?: () => void;
}

type ProfileTab = 'posts' | 'media' | 'liked' | 'saved';

export function ProfileView({
  profile,
  currentUser,
  allPosts,
  likedPostIds,
  bookmarkedPostIds,
  isFollowing,
  onLikeChange,
  onBookmarkChange,
  onFollowChange,
  onMessageUser,
  onSelectAuthor,
  onBack,
}: ProfileViewProps) {
  const { updatePublicProfile } = useAuth();
  const { pushToast } = useToast();
  const isOwner = profile.userId === currentUser.userId;

  const [tab, setTab] = useState<ProfileTab>('posts');
  const [followBusy, setFollowBusy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [handle, setHandle] = useState(profile.handle);
  const [bio, setBio] = useState(profile.bio);
  const [location, setLocation] = useState(profile.location);
  const [website, setWebsite] = useState(profile.website);
  const [avatarUrl, setAvatarUrl] = useState(profile.avatarUrl);
  const [coverUrl, setCoverUrl] = useState(profile.coverUrl || DEFAULT_COVER_URL);
  const [isDiscoverable, setIsDiscoverable] = useState(profile.isDiscoverable);
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<'avatar' | 'cover' | null>(null);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const openEditModal = () => {
    setDisplayName(profile.displayName);
    setHandle(profile.handle);
    setBio(profile.bio);
    setLocation(profile.location);
    setWebsite(profile.website);
    setAvatarUrl(profile.avatarUrl);
    setCoverUrl(profile.coverUrl || DEFAULT_COVER_URL);
    setIsDiscoverable(profile.isDiscoverable);
    setEditing(true);
  };

  const handleImageUpload = async (file: File | undefined, target: 'avatar' | 'cover') => {
    if (!file) return;
    setUploadingField(target);
    try {
      const uploaded = await uploadMediaFile(file);
      if (uploaded.mediaType !== 'image') {
        throw new Error('Please choose an image file (JPG, PNG, WebP, or GIF).');
      }
      if (target === 'avatar') setAvatarUrl(uploaded.url);
      else setCoverUrl(uploaded.url);
      pushToast(`${target === 'avatar' ? 'Avatar' : 'Cover'} ready — save profile to apply`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploadingField(null);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim() || saving) return;
    setSaving(true);
    try {
      await updatePublicProfile({
        displayName,
        handle,
        bio,
        location,
        website,
        avatarUrl,
        coverUrl,
        isDiscoverable,
      });
      setEditing(false);
      pushToast('Profile updated', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleFollowToggle = async () => {
    if (followBusy || isOwner) return;
    setFollowBusy(true);
    try {
      const next = await toggleFollowUser({
        actor: currentUser,
        target: profile,
        currentlyFollowing: isFollowing,
      });
      onFollowChange(profile.userId, next);
      pushToast(next ? `Following @${profile.handle}` : `Unfollowed @${profile.handle}`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update follow status.', 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const authoredPosts = useMemo(
    () => allPosts.filter((p) => p.authorId === profile.userId),
    [allPosts, profile.userId]
  );

  const mediaPosts = useMemo(
    () => authoredPosts.filter((p) => p.mediaType !== 'none' && sanitizeSafeUrl(p.mediaUrl, true)),
    [authoredPosts]
  );

  const likedPosts = useMemo(
    () => (isOwner ? allPosts.filter((p) => likedPostIds.has(p.postId)) : []),
    [allPosts, isOwner, likedPostIds]
  );

  const savedPosts = useMemo(
    () => (isOwner ? allPosts.filter((p) => bookmarkedPostIds.has(p.postId)) : []),
    [allPosts, isOwner, bookmarkedPostIds]
  );

  const safeCover = sanitizeSafeUrl(profile.coverUrl || DEFAULT_COVER_URL, true) || DEFAULT_COVER_URL;
  const safeWebsite = sanitizeSafeUrl(profile.website, false);
  const joinLabel = profile.createdAt
    ? profile.createdAt.toDate().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : 'Member';

  const tabs: Array<[ProfileTab, string]> = isOwner
    ? [
        ['posts', `Posts (${authoredPosts.length})`],
        ['media', `Media (${mediaPosts.length})`],
        ['liked', `Liked (${likedPosts.length})`],
        ['saved', `Saved (${savedPosts.length})`],
      ]
    : [
        ['posts', `Posts (${authoredPosts.length})`],
        ['media', `Media (${mediaPosts.length})`],
      ];

  const displayedList =
    tab === 'posts'
      ? authoredPosts
      : tab === 'liked'
      ? likedPosts
      : tab === 'saved'
      ? savedPosts
      : [];

  return (
    <div className="mx-auto max-w-4xl min-h-screen border-x border-slate-200 dark:border-[#1E232E]">
      {/* Sticky subtle header */}
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 dark:border-[#1E232E] bg-white/90 dark:bg-[#0B0D11]/90 backdrop-blur-md px-4 py-3 sm:px-6">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181C24]"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <div className="min-w-0">
          <h1 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
            {profile.displayName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {authoredPosts.length} posts
          </p>
        </div>
      </header>

      {/* Cover Banner */}
      <div className="relative h-44 sm:h-56 w-full bg-[#12151B] overflow-hidden">
        <img
          src={safeCover}
          alt={`${profile.displayName} cover`}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent" />
      </div>

      {/* Identity Block */}
      <div className="px-4 sm:px-6 pb-6">
        <div className="flex flex-wrap items-end justify-between gap-4 -mt-12 sm:-mt-14 relative z-10">
          <div className="rounded-full ring-4 ring-[#F8F9FB] dark:ring-[#0B0D11]">
            <Avatar src={profile.avatarUrl} name={profile.displayName} size="xl" />
          </div>

          <div className="flex items-center gap-2 pt-3">
            {isOwner ? (
              <button
                type="button"
                onClick={openEditModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#12151B] px-4 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#181C24] transition-colors whitespace-nowrap"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit profile
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onMessageUser(profile.userId)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#12151B] px-3.5 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#181C24] transition-colors whitespace-nowrap"
                >
                  <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  Message
                </button>
                <button
                  type="button"
                  disabled={followBusy}
                  onClick={() => void handleFollowToggle()}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
                    isFollowing
                      ? 'border border-slate-300 dark:border-[#2A303E] bg-white dark:bg-[#12151B] text-slate-900 dark:text-slate-100 hover:border-red-400 hover:text-red-500'
                      : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                  }`}
                >
                  {isFollowing ? (
                    <>
                      <UserCheck className="h-3.5 w-3.5" />
                      Following
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-3.5 w-3.5" />
                      Follow
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="mt-4">
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {profile.displayName}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">@{profile.handle}</p>

          {profile.bio && (
            <p className="mt-3 max-w-2xl whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {profile.bio}
            </p>
          )}

          {/* Clean unboxed metadata row */}
          <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
            {profile.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" />
                {profile.location}
              </span>
            )}
            {safeWebsite && (
              <a
                href={safeWebsite}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#2563EB] dark:text-[#60A5FA] hover:underline"
              >
                <LinkIcon className="h-3.5 w-3.5" />
                {safeWebsite.replace(/^https?:\/\//, '')}
              </a>
            )}
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" />
              Joined {joinLabel}
            </span>
          </div>

          {/* Live dynamic counts */}
          <div className="mt-4 flex flex-wrap items-center gap-5 text-sm tabular-nums">
            <span>
              <strong className="font-semibold text-slate-900 dark:text-white">
                {Math.max(0, profile.followingCount)}
              </strong>{' '}
              <span className="text-slate-500 dark:text-slate-400 text-xs">Following</span>
            </span>
            <span>
              <strong className="font-semibold text-slate-900 dark:text-white">
                {Math.max(0, profile.followersCount)}
              </strong>{' '}
              <span className="text-slate-500 dark:text-slate-400 text-xs">Followers</span>
            </span>
            <span>
              <strong className="font-semibold text-slate-900 dark:text-white">
                {Math.max(0, profile.likesReceivedCount)}
              </strong>{' '}
              <span className="text-slate-500 dark:text-slate-400 text-xs">Likes received</span>
            </span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-y border-slate-200 dark:border-[#1E232E] px-4 sm:px-6 overflow-x-auto">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`relative px-4 py-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              tab === key
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {label}
            {tab === key && (
              <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-[#2563EB] dark:bg-[#3B82F6]" />
            )}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 'media' ? (
        mediaPosts.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-slate-500 dark:text-slate-400">
            No images or videos shared yet.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-4 sm:p-6">
            {mediaPosts.map((post) => {
              const url = sanitizeSafeUrl(post.mediaUrl, true);
              return (
                <div
                  key={post.postId}
                  className="relative aspect-square overflow-hidden rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-100 dark:bg-[#12151B]"
                >
                  {post.mediaType === 'video' ? (
                    <>
                      <video
                        src={url}
                        controls
                        preload="metadata"
                        playsInline
                        className="h-full w-full bg-black object-cover"
                      />
                      <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                        <Film className="h-3 w-3" />
                        Video
                      </span>
                    </>
                  ) : (
                    <img
                      src={url}
                      alt={post.content ? post.content.slice(0, 60) : 'Media post'}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : displayedList.length === 0 ? (
        <div className="px-6 py-16 text-center text-sm text-slate-500 dark:text-slate-400">
          {tab === 'posts'
            ? 'No posts published yet.'
            : tab === 'liked'
            ? 'Posts you like will appear here.'
            : 'Posts you bookmark will appear here.'}
        </div>
      ) : (
        <div>
          {displayedList.map((post) => (
            <PostCard
              key={post.postId}
              post={post}
              currentUser={currentUser}
              liked={likedPostIds.has(post.postId)}
              bookmarked={bookmarkedPostIds.has(post.postId)}
              onLikeChange={onLikeChange}
              onBookmarkChange={onBookmarkChange}
              onSelectAuthor={onSelectAuthor}
            />
          ))}
        </div>
      )}

      {/* Edit Profile Modal */}
      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto"
        >
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1E232E] px-6 py-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Edit profile
              </h2>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Cover uploader */}
              <div className="relative h-32 rounded-xl overflow-hidden bg-slate-200 dark:bg-[#1B202A]">
                <img
                  src={sanitizeSafeUrl(coverUrl, true) || DEFAULT_COVER_URL}
                  alt="Cover preview"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                <button
                  type="button"
                  disabled={uploadingField !== null}
                  onClick={() => coverInputRef.current?.click()}
                  className="absolute inset-0 flex items-center justify-center gap-2 bg-black/40 text-xs font-medium text-white hover:bg-black/55 transition-colors"
                >
                  {uploadingField === 'cover' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Camera className="h-4 w-4" />
                  )}
                  Change cover
                </button>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    void handleImageUpload(e.target.files?.[0], 'cover');
                    e.target.value = '';
                  }}
                />
              </div>

              {/* Avatar uploader */}
              <div className="flex items-center gap-4">
                <Avatar src={avatarUrl} name={displayName || profile.displayName} size="lg" />
                <button
                  type="button"
                  disabled={uploadingField !== null}
                  onClick={() => avatarInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-[#2A303E] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#181C24]"
                >
                  {uploadingField === 'avatar' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5" />
                  )}
                  Upload avatar
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    void handleImageUpload(e.target.files?.[0], 'avatar');
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Display name
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value.slice(0, 60))}
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#0B0D11] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Handle
                  <input
                    type="text"
                    required
                    value={handle}
                    onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_.\-]/g, '').slice(0, 32))}
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#0B0D11] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Bio
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value.slice(0, 320))}
                  placeholder="Tell people a bit about yourself…"
                  className="mt-1 w-full resize-none rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#0B0D11] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Location
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value.slice(0, 80))}
                    placeholder="City, Country"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#0B0D11] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Website
                  <input
                    type="url"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value.slice(0, 240))}
                    placeholder="https://…"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#0B0D11] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
                  />
                </label>
              </div>

              <label className="flex items-center justify-between pt-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <span>Allow other members to discover my profile</span>
                <input
                  type="checkbox"
                  checked={isDiscoverable}
                  onChange={(e) => setIsDiscoverable(e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 dark:border-[#1E232E] px-6 py-4">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-lg px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploadingField !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
