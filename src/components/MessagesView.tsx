import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Lock,
  Send,
  ShieldCheck,
  Eye,
  EyeOff,
  KeyRound,
  Search,
  ArrowLeft,
  Download,
  Upload,
  RefreshCw,
  Check,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import {
  ConversationItem,
  DecryptedMessage,
  E2EE_ALGORITHM,
  EMPTY_VAULT_URL,
  EncryptedMessageDoc,
  UserPublic,
} from '@/src/types/relay';
import {
  computeCombinedSafetyNumber,
  decryptMessageFromEnvelope,
  KeyBackupBundle,
} from '@/src/lib/crypto';
import { ensureConversation, sendEncryptedMessage } from '@/src/lib/firestoreActions';
import { formatRelativeTime, makeConversationId } from '@/src/lib/validation';
import { useAuth } from '@/src/context/AuthContext';
import { useToast } from '@/src/context/ToastContext';
import { Avatar } from './Avatar';

interface MessagesViewProps {
  currentUser: UserPublic;
  allMembers: UserPublic[];
  initialPeerId?: string | null;
  onlineUserIds: Set<string>;
  typingByConversation: Record<string, Set<string>>;
  onJoinConversation: (id: string) => void;
  onLeaveConversation: (id: string) => void;
  onSendTyping: (id: string, typing: boolean) => void;
  onSelectProfile: (userId: string) => void;
}

export function MessagesView({
  currentUser,
  allMembers,
  initialPeerId,
  onlineUserIds,
  typingByConversation,
  onJoinConversation,
  onLeaveConversation,
  onSendTyping,
  onSelectProfile,
}: MessagesViewProps) {
  const {
    localPublicKeyJwk,
    localFingerprint,
    keyMismatch,
    createKeyBackup,
    restoreKeyBackup,
    confirmRotateIdentityKey,
  } = useAuth();
  const { pushToast } = useToast();

  const [conversationsMap, setConversationsMap] = useState<Record<string, ConversationItem>>({});
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(
    initialPeerId || currentUser.userId
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(initialPeerId));

  const [rawMessages, setRawMessages] = useState<EncryptedMessageDoc[]>([]);
  const [decryptedMessages, setDecryptedMessages] = useState<DecryptedMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [inspectCipher, setInspectCipher] = useState(false);

  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [safetyNumber, setSafetyNumber] = useState('');
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreFileText, setRestoreFileText] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialPeerId) {
      setSelectedPeerId(initialPeerId);
      setMobileShowThread(true);
    }
  }, [initialPeerId]);

  // Listen to conversations where user is participantA or participantB (proves Pillar 8 rule compliance)
  useEffect(() => {
    const uid = currentUser.userId;
    const qA = query(collection(db, 'conversations'), where('participantA', '==', uid), limit(50));
    const qB = query(collection(db, 'conversations'), where('participantB', '==', uid), limit(50));

    const handleSnap = (docs: ConversationItem[]) => {
      setConversationsMap((prev) => {
        const next = { ...prev };
        for (const c of docs) next[c.conversationId] = c;
        return next;
      });
    };

    const unsubA = onSnapshot(
      qA,
      (snap) => handleSnap(snap.docs.map((d) => d.data() as ConversationItem)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'conversations')
    );
    const unsubB = onSnapshot(
      qB,
      (snap) => handleSnap(snap.docs.map((d) => d.data() as ConversationItem)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'conversations')
    );

    return () => {
      unsubA();
      unsubB();
    };
  }, [currentUser.userId]);

  const memberById = useMemo(() => {
    const map = new Map<string, UserPublic>();
    map.set(currentUser.userId, currentUser);
    for (const m of allMembers) map.set(m.userId, m);
    return map;
  }, [allMembers, currentUser]);

  const selectedPeer = useMemo(
    () => (selectedPeerId ? memberById.get(selectedPeerId) || null : null),
    [memberById, selectedPeerId]
  );

  const activeConversationId = useMemo(
    () =>
      selectedPeerId ? makeConversationId(currentUser.userId, selectedPeerId) : null,
    [currentUser.userId, selectedPeerId]
  );

  // Join WebSocket room & subscribe to messages subcollection
  useEffect(() => {
    if (!activeConversationId || !selectedPeerId) {
      setRawMessages([]);
      setDecryptedMessages([]);
      return;
    }

    let cancelled = false;
    onJoinConversation(activeConversationId);

    // Ensure conversation doc exists before attaching messages listener
    let unsub: (() => void) | null = null;
    void (async () => {
      try {
        await ensureConversation(currentUser.userId, selectedPeerId);
        if (cancelled) return;
        const msgPath = `conversations/${activeConversationId}/messages`;
        const q = query(collection(db, msgPath), orderBy('createdAt', 'asc'), limit(100));
        unsub = onSnapshot(
          q,
          (snap) => {
            setRawMessages(snap.docs.map((d) => d.data() as EncryptedMessageDoc));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, msgPath)
        );
      } catch (err) {
        console.error('Conversation init error:', err);
      }
    })();

    return () => {
      cancelled = true;
      onLeaveConversation(activeConversationId);
      unsub?.();
    };
  }, [activeConversationId, currentUser.userId, onJoinConversation, onLeaveConversation, selectedPeerId]);

  // Decrypt every message locally via Web Crypto API
  useEffect(() => {
    let active = true;
    async function decryptAll() {
      const results: DecryptedMessage[] = await Promise.all(
        rawMessages.map(async (m) => {
          const plaintext = await decryptMessageFromEnvelope({
            userId: currentUser.userId,
            conversationId: m.conversationId,
            senderId: m.senderId,
            ciphertext: m.ciphertext,
            iv: m.iv,
            salt: m.salt,
            senderPublicKeyJwk: m.senderPublicKeyJwk,
            recipientPublicKeyJwk: m.recipientPublicKeyJwk,
            aad: m.aad,
          });
          return {
            ...m,
            plaintext,
            decryptionError: plaintext === null,
          };
        })
      );
      if (active) {
        setDecryptedMessages(results);
        window.setTimeout(() => {
          scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 50);
      }
    }
    void decryptAll();
    return () => {
      active = false;
    };
  }, [rawMessages, currentUser.userId]);

  // Compute safety number when verification modal opens
  useEffect(() => {
    if (!showVerifyModal || !localPublicKeyJwk || !selectedPeer?.ecdhPublicKeyJwk) {
      return;
    }
    let active = true;
    void computeCombinedSafetyNumber(localPublicKeyJwk, selectedPeer.ecdhPublicKeyJwk).then(
      (num) => {
        if (active) setSafetyNumber(num);
      }
    );
    return () => {
      active = false;
    };
  }, [showVerifyModal, localPublicKeyJwk, selectedPeer]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!activeConversationId) return;
    onSendTyping(activeConversationId, val.length > 0);
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      onSendTyping(activeConversationId, false);
    }, 1800);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || !selectedPeer || sending) return;
    const recipientKey =
      selectedPeer.userId === currentUser.userId
        ? localPublicKeyJwk || selectedPeer.ecdhPublicKeyJwk
        : selectedPeer.ecdhPublicKeyJwk;
    if (!recipientKey) {
      pushToast('This user has not published an encryption key yet.', 'error');
      return;
    }
    setSending(true);
    try {
      await sendEncryptedMessage({
        sender: currentUser,
        recipient: selectedPeer,
        recipientPublicKeyJwk: recipientKey,
        plaintext: draft,
      });
      setDraft('');
      if (activeConversationId) onSendTyping(activeConversationId, false);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Encryption or send failed.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleExportBackup = async () => {
    if (backupPassphrase.length < 8) {
      pushToast('Use a passphrase of at least 8 characters.', 'error');
      return;
    }
    setKeyBusy(true);
    try {
      const bundle = await createKeyBackup(backupPassphrase);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `relay-key-backup-${currentUser.handle}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupPassphrase('');
      pushToast('Encrypted key backup downloaded', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not export key backup.', 'error');
    } finally {
      setKeyBusy(false);
    }
  };

  const handleImportBackup = async () => {
    if (!restoreFileText.trim() || !restorePassphrase) {
      pushToast('Select a backup file and enter your passphrase.', 'error');
      return;
    }
    setKeyBusy(true);
    try {
      const bundle = JSON.parse(restoreFileText) as KeyBackupBundle;
      await restoreKeyBackup(bundle, restorePassphrase);
      setRestorePassphrase('');
      setRestoreFileText('');
      setShowKeyModal(false);
      pushToast('Identity key restored successfully', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to decrypt key backup.', 'error');
    } finally {
      setKeyBusy(false);
    }
  };

  const handleRotateKey = async () => {
    setKeyBusy(true);
    try {
      await confirmRotateIdentityKey();
      setConfirmRotate(false);
      setShowKeyModal(false);
      pushToast('New ECDH P-384 keypair generated and published', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to rotate key.', 'error');
    } finally {
      setKeyBusy(false);
    }
  };

  const peerList = useMemo(() => {
    const others = allMembers.filter((m) => m.userId !== currentUser.userId);
    const ordered: UserPublic[] = [currentUser, ...others];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.handle.toLowerCase().includes(q)
    );
  }, [allMembers, currentUser, searchQuery]);

  const peerIsTyping =
    activeConversationId &&
    selectedPeerId &&
    selectedPeerId !== currentUser.userId &&
    Boolean(typingByConversation[activeConversationId]?.has(selectedPeerId));

  return (
    <div className="flex h-[calc(100vh-4rem)] lg:h-screen w-full overflow-hidden">
      {/* Left Conversation / Directory List */}
      <aside
        className={`${
          mobileShowThread ? 'hidden md:flex' : 'flex'
        } w-full md:w-80 shrink-0 flex-col border-r border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#0E1117]`}
      >
        <div className="border-b border-slate-200 dark:border-[#1E232E] px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Messages
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                ECDH P-384 · AES-256-GCM
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowKeyModal(true)}
              title="Manage encryption keys & backups"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-[#242934] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181C24] transition-colors"
            >
              <KeyRound className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search members…"
              className="w-full rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#12151B] pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none"
            />
          </div>
        </div>

        {keyMismatch && (
          <button
            type="button"
            onClick={() => setShowKeyModal(true)}
            className="mx-3 mt-3 flex items-start gap-2 rounded-lg border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-left text-xs text-amber-800 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              New device key detected. Click to restore your key backup or publish this device key.
            </span>
          </button>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#181C24]">
          {peerList.map((member) => {
            const isSelf = member.userId === currentUser.userId;
            const convId = makeConversationId(currentUser.userId, member.userId);
            const conv = conversationsMap[convId];
            const isSelected = selectedPeerId === member.userId;
            const isOnline = !isSelf && onlineUserIds.has(member.userId);

            return (
              <button
                key={member.userId}
                type="button"
                onClick={() => {
                  setSelectedPeerId(member.userId);
                  setMobileShowThread(true);
                }}
                className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors ${
                  isSelected
                    ? 'bg-slate-100 dark:bg-[#161A23]'
                    : 'hover:bg-slate-50 dark:hover:bg-[#12161E]'
                }`}
              >
                <Avatar
                  src={member.avatarUrl}
                  name={member.displayName}
                  size="md"
                  online={isOnline}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {isSelf ? 'Encrypted Vault' : member.displayName}
                    </span>
                    {conv?.updatedAt && (
                      <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                        {formatRelativeTime(conv.updatedAt.toDate())}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                    <Lock className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">
                      {isSelf
                        ? 'Private notes to yourself'
                        : conv?.lastMessageCipherPreview &&
                          conv.lastMessageCipherPreview !== 'No messages yet'
                        ? conv.lastMessageCipherPreview
                        : `@${member.handle}`}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}

          {allMembers.filter((m) => m.userId !== currentUser.userId).length === 0 && (
            <div className="p-5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              No other members have joined yet. Test end-to-end encryption right now in your{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Encrypted Vault
              </span>{' '}
              above — every message is encrypted locally before leaving your browser.
            </div>
          )}
        </div>
      </aside>

      {/* Right Active Thread */}
      <section
        className={`${
          mobileShowThread ? 'flex' : 'hidden md:flex'
        } min-w-0 flex-1 flex-col bg-[#F8F9FB] dark:bg-[#0B0D11]`}
      >
        {selectedPeer ? (
          <>
            {/* Thread Header */}
            <header className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#0E1117] px-4 py-3 sm:px-6">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowThread(false)}
                  aria-label="Back to conversations"
                  className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181C24]"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onSelectProfile(selectedPeer.userId)}
                  className="flex items-center gap-3 min-w-0 text-left"
                >
                  <Avatar
                    src={selectedPeer.avatarUrl}
                    name={selectedPeer.displayName}
                    size="sm"
                    online={
                      selectedPeer.userId !== currentUser.userId &&
                      onlineUserIds.has(selectedPeer.userId)
                    }
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {selectedPeer.userId === currentUser.userId
                        ? 'Private Encrypted Vault'
                        : selectedPeer.displayName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {peerIsTyping
                        ? 'Typing…'
                        : selectedPeer.userId === currentUser.userId
                        ? 'Only readable with your local private key'
                        : onlineUserIds.has(selectedPeer.userId)
                        ? 'Online · End-to-end encrypted'
                        : 'End-to-end encrypted'}
                    </div>
                  </div>
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectCipher((v) => !v)}
                  title={inspectCipher ? 'Show decrypted text' : 'Inspect stored ciphertext'}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    inspectCipher
                      ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB] dark:border-[#3B82F6] dark:text-[#60A5FA]'
                      : 'border-slate-200 dark:border-[#242934] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181C24]'
                  }`}
                >
                  {inspectCipher ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  <span className="hidden sm:inline">
                    {inspectCipher ? 'Hide Cipher' : 'Inspect Cipher'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowVerifyModal(true)}
                  title="Verify safety number"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#242934] px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181C24] transition-colors whitespace-nowrap"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="hidden sm:inline">Verify</span>
                </button>
              </div>
            </header>

            {/* Messages Feed */}
            <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 space-y-4">
              {decryptedMessages.length === 0 ? (
                <div className="mx-auto flex max-w-md flex-col items-center justify-center py-12 text-center">
                  <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-[#242934] w-56 aspect-[4/3] mb-5">
                    <img
                      src={EMPTY_VAULT_URL}
                      alt="Brushed anodized aluminum geometric vault cube"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {selectedPeer.userId === currentUser.userId
                      ? 'Your Private Encrypted Vault'
                      : `Encrypted chat with ${selectedPeer.displayName}`}
                  </h2>
                  <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    Every message sent here is encrypted in your browser using{' '}
                    <span className="font-mono">{E2EE_ALGORITHM}</span>. Only your device keys can decrypt it.
                  </p>
                </div>
              ) : (
                decryptedMessages.map((msg) => {
                  const mine = msg.senderId === currentUser.userId;
                  return (
                    <div
                      key={msg.messageId}
                      className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[85%] sm:max-w-[70%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                          inspectCipher
                            ? 'border border-slate-300 dark:border-[#2A303E] bg-slate-100 dark:bg-[#12151B] font-mono text-[11px] text-slate-700 dark:text-slate-300'
                            : mine
                            ? 'bg-[#2563EB] text-white'
                            : 'border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#141820] text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {inspectCipher ? (
                          <div className="space-y-1 break-all">
                            <div className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              {msg.algorithm}
                            </div>
                            <div>ct: {msg.ciphertext}</div>
                            <div className="text-slate-500">iv: {msg.iv}</div>
                            <div className="text-slate-500">salt: {msg.salt.slice(0, 24)}…</div>
                          </div>
                        ) : msg.decryptionError ? (
                          <span className="inline-flex items-center gap-1.5 text-xs italic opacity-80">
                            <Lock className="h-3.5 w-3.5" />
                            Encrypted with a different device key
                          </span>
                        ) : (
                          <p className="whitespace-pre-wrap break-words">{msg.plaintext}</p>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 px-1 text-[11px] text-slate-400 tabular-nums">
                        <Lock className="h-2.5 w-2.5" />
                        <span>{formatRelativeTime(msg.createdAt?.toDate())}</span>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={scrollEndRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={handleSend}
              className="border-t border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#0E1117] px-4 py-3 sm:px-6"
            >
              <div className="flex items-center gap-2.5">
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value.slice(0, 4000))}
                  placeholder={
                    selectedPeer.userId === currentUser.userId
                      ? 'Write a private encrypted note…'
                      : `Message ${selectedPeer.displayName} (encrypted)…`
                  }
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#12151B] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!draft.trim() || sending}
                  className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-[#2563EB] px-4 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-40 transition-colors whitespace-nowrap"
                >
                  <Send className="h-4 w-4" />
                  <span className="hidden sm:inline">{sending ? 'Encrypting…' : 'Send'}</span>
                </button>
              </div>
            </form>
          </>
        ) : null}
      </section>

      {/* Safety Number Verification Modal */}
      {showVerifyModal && selectedPeer && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Verify Encryption
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowVerifyModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Compare this safety number with {selectedPeer.displayName} over another channel to verify end-to-end key integrity.
            </p>
            <div className="mt-4 rounded-xl border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#0B0D11] p-4 text-center font-mono text-sm tracking-wider text-slate-900 dark:text-slate-100 tabular-nums">
              {safetyNumber || 'Computing…'}
            </div>
            <div className="mt-4 space-y-2.5 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Your device fingerprint</div>
                <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 tabular-nums break-all">
                  {localFingerprint}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">
                  {selectedPeer.displayName} fingerprint
                </div>
                <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 tabular-nums break-all">
                  {selectedPeer.keyFingerprint || 'Unavailable'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Cipher suite</div>
                <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                  {E2EE_ALGORITHM}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowVerifyModal(false)}
              className="mt-6 w-full rounded-lg bg-slate-900 dark:bg-white py-2.5 text-sm font-medium text-white dark:text-slate-900"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Key Backup / Restore / Rotation Modal */}
      {showKeyModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] p-6 space-y-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-[#2563EB] dark:text-[#3B82F6]" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Device Encryption Keys
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowKeyModal(false);
                  setConfirmRotate(false);
                }}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#0B0D11] p-3.5 text-xs">
              <div className="text-slate-500 dark:text-slate-400">Active local fingerprint</div>
              <div className="mt-1 font-mono text-slate-900 dark:text-slate-100 tabular-nums break-all">
                {localFingerprint}
              </div>
            </div>

            {/* Export Encrypted Backup */}
            <div className="space-y-2.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Export encrypted backup
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your private key is wrapped with PBKDF2-SHA-384 (600,000 iterations) and AES-256-GCM before download.
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={backupPassphrase}
                  onChange={(e) => setBackupPassphrase(e.target.value)}
                  placeholder="Backup passphrase (8+ chars)"
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#0B0D11] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={keyBusy}
                  onClick={handleExportBackup}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
              </div>
            </div>

            {/* Import Encrypted Backup */}
            <div className="space-y-2.5 border-t border-slate-200 dark:border-[#1E232E] pt-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Restore from backup
              </h3>
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  file.text().then(setRestoreFileText).catch(() => {});
                }}
                className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 dark:file:bg-[#1E232E] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 dark:file:text-slate-200"
              />
              <div className="flex gap-2">
                <input
                  type="password"
                  value={restorePassphrase}
                  onChange={(e) => setRestorePassphrase(e.target.value)}
                  placeholder="Passphrase to unlock backup"
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#0B0D11] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={keyBusy}
                  onClick={handleImportBackup}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-[#2A303E] px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#181C24] disabled:opacity-50 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Restore
                </button>
              </div>
            </div>

            {/* Rotate Key */}
            <div className="border-t border-slate-200 dark:border-[#1E232E] pt-5 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
                Rotating publishes a brand-new ECDH P-384 keypair. Prior messages require your old key backup to decrypt.
              </div>
              {confirmRotate ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={keyBusy}
                    onClick={handleRotateKey}
                    className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Confirm rotate
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRotate(false)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRotate(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 dark:border-red-900/60 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Rotate key
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
