import { Timestamp } from 'firebase/firestore';

export type NavSection =
  | 'feed'
  | 'messages'
  | 'notifications'
  | 'ai'
  | 'dashboard'
  | 'profile';

export const DEFAULT_COVER_URL =
  '/src/assets/images/default_cover_obsidian_1798795555182.jpg';
export const AUTH_HERO_URL =
  '/src/assets/images/auth_hero_art_1798795557828.jpg';
export const EMPTY_VAULT_URL =
  '/src/assets/images/empty_vault_art_1798795556746.jpg';

export const E2EE_ALGORITHM = 'ECDH-P384+HKDF-SHA384+AES-256-GCM' as const;

export interface EcdhPublicJwk {
  kty: string;
  crv: string;
  x: string;
  y: string;
  ext?: boolean;
  key_ops?: string[];
}

export interface UserPublic {
  userId: string;
  displayName: string;
  handle: string;
  bio: string;
  location: string;
  website: string;
  avatarUrl: string;
  coverUrl: string;
  ecdhPublicKeyJwk?: EcdhPublicJwk | null;
  keyFingerprint: string;
  isDiscoverable: boolean;
  postsCount: number;
  followersCount: number;
  followingCount: number;
  likesReceivedCount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserPrivate {
  userId: string;
  email: string;
  theme: 'dark' | 'light';
  notifyLikes: boolean;
  notifyComments: boolean;
  notifyFollows: boolean;
  notifyMessages: boolean;
  keyBackupSaved: boolean;
  updatedAt: Timestamp | null;
}

export interface PostItem {
  postId: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatarUrl: string;
  content: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  visibility: 'public' | 'private';
  tags: string[];
  likesCount: number;
  commentsCount: number;
  bookmarksCount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CommentItem {
  commentId: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatarUrl: string;
  content: string;
  createdAt: Timestamp | null;
}

export interface FollowEdge {
  followId: string;
  followerId: string;
  followingId: string;
  createdAt: Timestamp | null;
}

export interface ConversationItem {
  conversationId: string;
  participantA: string;
  participantB: string;
  lastMessageCipherPreview: string;
  lastMessageSenderId: string;
  isSelfVault: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface EncryptedMessageDoc {
  messageId: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  ciphertext: string;
  iv: string;
  salt: string;
  senderPublicKeyJwk: EcdhPublicJwk;
  recipientPublicKeyJwk: EcdhPublicJwk;
  algorithm: typeof E2EE_ALGORITHM;
  aad: string;
  createdAt: Timestamp | null;
}

export interface DecryptedMessage extends EncryptedMessageDoc {
  plaintext: string | null;
  decryptionError?: boolean;
}

export type NotificationType = 'like' | 'comment' | 'follow' | 'message';

export interface NotificationItem {
  notificationId: string;
  recipientId: string;
  actorId: string;
  actorName: string;
  actorAvatarUrl: string;
  type: NotificationType;
  targetId: string;
  preview: string;
  read: boolean;
  createdAt: Timestamp | null;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  createdAt: number;
}
