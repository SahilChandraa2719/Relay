import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '@/src/lib/firebase';

export function useRealtimePresence(userId: string | undefined) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [typingByConversation, setTypingByConversation] = useState<Record<string, Set<string>>>({});
  const typingTimeouts = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (!userId) return;
    let active = true;

    async function connect() {
      if (!active || !auth.currentUser) return;
      let token = '';
      try {
        token = await auth.currentUser.getIdToken();
      } catch {
        return;
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        socket.send(JSON.stringify({ type: 'auth', token }));
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as {
            type: string;
            onlineUserIds?: string[];
            userId?: string;
            online?: boolean;
            conversationId?: string;
          };
          if (data.type === 'auth:ok' && Array.isArray(data.onlineUserIds)) {
            setOnlineUserIds(new Set(data.onlineUserIds));
          } else if (data.type === 'presence' && data.userId) {
            setOnlineUserIds((prev) => {
              const next = new Set(prev);
              if (data.online) next.add(data.userId!);
              else next.delete(data.userId!);
              return next;
            });
          } else if (
            (data.type === 'typing:start' || data.type === 'typing:stop') &&
            data.conversationId &&
            data.userId
          ) {
            const key = `${data.conversationId}:${data.userId}`;
            const oldTimer = typingTimeouts.current.get(key);
            if (oldTimer) window.clearTimeout(oldTimer);

            setTypingByConversation((prev) => {
              const next = { ...prev };
              const set = new Set(next[data.conversationId!] || []);
              if (data.type === 'typing:start') {
                set.add(data.userId!);
                const timer = window.setTimeout(() => {
                  setTypingByConversation((cur) => {
                    const updated = { ...cur };
                    const curSet = new Set(updated[data.conversationId!] || []);
                    curSet.delete(data.userId!);
                    updated[data.conversationId!] = curSet;
                    return updated;
                  });
                }, 3500);
                typingTimeouts.current.set(key, timer);
              } else {
                set.delete(data.userId!);
              }
              next[data.conversationId!] = set;
              return next;
            });
          }
        } catch {
          // ignore malformed messages
        }
      };

      socket.onclose = () => {
        wsRef.current = null;
        if (active) {
          reconnectTimerRef.current = window.setTimeout(connect, 4000);
        }
      };

      socket.onerror = () => {
        socket.close();
      };
    }

    void connect();

    return () => {
      active = false;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      typingTimeouts.current.forEach((timer) => window.clearTimeout(timer));
      typingTimeouts.current.clear();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [userId]);

  const joinConversation = useCallback((conversationId: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:join', conversationId }));
    }
  }, []);

  const leaveConversation = useCallback((conversationId: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:leave', conversationId }));
    }
  }, []);

  const sendTyping = useCallback((conversationId: string, typing: boolean) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: typing ? 'typing:start' : 'typing:stop',
          conversationId,
        })
      );
    }
  }, []);

  return {
    onlineUserIds,
    typingByConversation,
    joinConversation,
    leaveConversation,
    sendTyping,
  };
}
