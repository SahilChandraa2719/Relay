import { useMemo, useState } from 'react';
import {
  Bell,
  Heart,
  MessageCircle,
  UserPlus,
  Lock,
  CheckCheck,
  Trash2,
} from 'lucide-react';
import { NotificationItem, NotificationType } from '@/src/types/relay';
import {
  deleteNotificationItem,
  markNotificationRead,
} from '@/src/lib/firestoreActions';
import { formatRelativeTime } from '@/src/lib/validation';
import { Avatar } from './Avatar';
import { useToast } from '@/src/context/ToastContext';

interface NotificationsViewProps {
  notifications: NotificationItem[];
  onOpenNotification: (item: NotificationItem) => void;
}

type FilterKey = 'all' | 'unread' | NotificationType;

export function NotificationsView({
  notifications,
  onOpenNotification,
}: NotificationsViewProps) {
  const { pushToast } = useToast();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [busyAll, setBusyAll] = useState(false);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const filtered = useMemo(() => {
    if (filter === 'all') return notifications;
    if (filter === 'unread') return notifications.filter((n) => !n.read);
    return notifications.filter((n) => n.type === filter);
  }, [filter, notifications]);

  const handleMarkAllRead = async () => {
    const unread = notifications.filter((n) => !n.read);
    if (unread.length === 0 || busyAll) return;
    setBusyAll(true);
    try {
      await Promise.all(unread.map((n) => markNotificationRead(n.notificationId)));
      pushToast('All notifications marked read', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to update notifications.', 'error');
    } finally {
      setBusyAll(false);
    }
  };

  const handleItemClick = async (item: NotificationItem) => {
    if (!item.read) {
      void markNotificationRead(item.notificationId).catch(() => {});
    }
    onOpenNotification(item);
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteNotificationItem(id);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not remove notification.', 'error');
    }
  };

  const tabs: Array<[FilterKey, string]> = [
    ['all', 'All'],
    ['unread', `Unread (${unreadCount})`],
    ['like', 'Likes'],
    ['comment', 'Comments'],
    ['message', 'Messages'],
    ['follow', 'Follows'],
  ];

  const typeMeta = (type: NotificationType) => {
    switch (type) {
      case 'like':
        return { Icon: Heart, label: 'liked your post', color: 'text-red-500' };
      case 'comment':
        return { Icon: MessageCircle, label: 'commented on your post', color: 'text-[#2563EB] dark:text-[#60A5FA]' };
      case 'follow':
        return { Icon: UserPlus, label: 'followed you', color: 'text-emerald-600 dark:text-emerald-400' };
      case 'message':
        return { Icon: Lock, label: 'sent an encrypted message', color: 'text-emerald-600 dark:text-emerald-400' };
    }
  };

  return (
    <div className="mx-auto max-w-3xl min-h-screen border-x border-slate-200 dark:border-[#1E232E]">
      <header className="sticky top-0 z-10 border-b border-slate-200 dark:border-[#1E232E] bg-white/90 dark:bg-[#0B0D11]/90 backdrop-blur-md px-4 py-4 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Notifications
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {unreadCount} unread · Live updates enabled
            </p>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              disabled={busyAll}
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#242934] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#181C24] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </button>
          )}
        </div>

        <div className="mt-4 flex items-center gap-1 overflow-x-auto pb-1">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                filter === key
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#181C24]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="divide-y divide-slate-200 dark:divide-[#1E232E]">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <Bell className="h-8 w-8 text-slate-300 dark:text-slate-700" />
            <h2 className="mt-4 font-display text-base font-semibold text-slate-900 dark:text-white">
              Nothing here yet
            </h2>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Likes, comments, new followers, and encrypted message alerts appear here instantly as they happen.
            </p>
          </div>
        ) : (
          filtered.map((item) => {
            const { Icon, label, color } = typeMeta(item.type);
            return (
              <div
                key={item.notificationId}
                className={`flex items-start gap-3.5 px-4 py-4 sm:px-6 transition-colors ${
                  item.read
                    ? 'hover:bg-slate-50 dark:hover:bg-[#101319]'
                    : 'bg-[#2563EB]/[0.04] dark:bg-[#3B82F6]/[0.06] hover:bg-[#2563EB]/[0.08]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleItemClick(item)}
                  className="flex min-w-0 flex-1 items-start gap-3.5 text-left"
                >
                  <Avatar src={item.actorAvatarUrl} name={item.actorName} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 text-sm">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${color}`} />
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.actorName}
                      </span>
                      <span className="text-slate-600 dark:text-slate-400">{label}</span>
                      <span aria-hidden="true" className="text-xs text-slate-400">
                        ·
                      </span>
                      <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {formatRelativeTime(item.createdAt?.toDate())}
                      </span>
                    </div>
                    {item.preview && (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                        {item.preview}
                      </p>
                    )}
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  {!item.read && (
                    <button
                      type="button"
                      onClick={() => void markNotificationRead(item.notificationId)}
                      className="rounded-md px-2 py-1 text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA] hover:bg-slate-200/50 dark:hover:bg-[#1B202A]"
                    >
                      Read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.notificationId)}
                    aria-label="Delete notification"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
