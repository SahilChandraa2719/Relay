import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  makeConversationId,
  makeFollowId,
  makeSafeId,
  normalizeTags,
  sanitizeSafeUrl,
} from './validation';
import {
  encryptMessageForPeer,
} from './crypto';
import {
  EcdhPublicJwk,
  NotificationType,
  PostItem,
  UserPublic,
} from '@/src/types/relay';

async function emitNotification(params: {
  recipientId: string;
  actor: UserPublic;
  type: NotificationType;
  targetId: string;
  preview: string;
}) {
  if (params.recipientId === params.actor.userId) return;
  const notificationId = makeSafeId('ntf');
  try {
    await setDoc(doc(db, 'notifications', notificationId), {
      notificationId,
      recipientId: params.recipientId,
      actorId: params.actor.userId,
      actorName: params.actor.displayName.slice(0, 60),
      actorAvatarUrl: sanitizeSafeUrl(params.actor.avatarUrl, true).slice(0, 600),
      type: params.type,
      targetId: params.targetId.slice(0, 260),
      preview: params.preview.slice(0, 140),
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Notification write skipped:', err);
  }
}

export async function createPost(params: {
  author: UserPublic;
  content: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  visibility: 'public' | 'private';
  tags: string[];
}): Promise<string> {
  const postId = makeSafeId('pst');
  const cleanContent = params.content.trim().slice(0, 5000);
  const cleanMedia = sanitizeSafeUrl(params.mediaUrl, true).slice(0, 600);
  if (!cleanContent && !cleanMedia) {
    throw new Error('Add text or attach an image/video before publishing.');
  }
  const cleanTags = normalizeTags(params.tags);

  const batch = writeBatch(db);
  batch.set(doc(db, 'posts', postId), {
    postId,
    authorId: params.author.userId,
    authorName: params.author.displayName.slice(0, 60),
    authorHandle: params.author.handle.slice(0, 32),
    authorAvatarUrl: sanitizeSafeUrl(params.author.avatarUrl, true).slice(0, 600),
    content: cleanContent,
    mediaUrl: cleanMedia,
    mediaType: cleanMedia ? params.mediaType : 'none',
    visibility: params.visibility,
    tags: cleanTags,
    likesCount: 0,
    commentsCount: 0,
    bookmarksCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users_public', params.author.userId), {
    postsCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return postId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `posts/${postId}`);
  }
}

export async function updatePost(params: {
  postId: string;
  author: UserPublic;
  content: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  visibility: 'public' | 'private';
  tags: string[];
}): Promise<void> {
  const cleanContent = params.content.trim().slice(0, 5000);
  const cleanMedia = sanitizeSafeUrl(params.mediaUrl, true).slice(0, 600);
  if (!cleanContent && !cleanMedia) {
    throw new Error('Post must contain text or media.');
  }
  try {
    await updateDoc(doc(db, 'posts', params.postId), {
      authorName: params.author.displayName.slice(0, 60),
      authorHandle: params.author.handle.slice(0, 32),
      authorAvatarUrl: sanitizeSafeUrl(params.author.avatarUrl, true).slice(0, 600),
      content: cleanContent,
      mediaUrl: cleanMedia,
      mediaType: cleanMedia ? params.mediaType : 'none',
      visibility: params.visibility,
      tags: normalizeTags(params.tags),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `posts/${params.postId}`);
  }
}

export async function deletePost(postId: string, authorId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'posts', postId));
  batch.update(doc(db, 'users_public', authorId), {
    postsCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `posts/${postId}`);
  }
}

export async function togglePostLike(params: {
  post: PostItem;
  actor: UserPublic;
  currentlyLiked: boolean;
}): Promise<boolean> {
  const { post, actor, currentlyLiked } = params;
  const likeRef = doc(db, 'posts', post.postId, 'likes', actor.userId);
  const indexRef = doc(db, 'likes_index', actor.userId, 'items', post.postId);
  const postRef = doc(db, 'posts', post.postId);
  const authorRef = doc(db, 'users_public', post.authorId);

  const batch = writeBatch(db);
  if (currentlyLiked) {
    batch.delete(likeRef);
    batch.delete(indexRef);
    batch.update(postRef, {
      likesCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    batch.update(authorRef, {
      likesReceivedCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(likeRef, {
      userId: actor.userId,
      postId: post.postId,
      createdAt: serverTimestamp(),
    });
    batch.set(indexRef, {
      userId: actor.userId,
      postId: post.postId,
      createdAt: serverTimestamp(),
    });
    batch.update(postRef, {
      likesCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    batch.update(authorRef, {
      likesReceivedCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    if (!currentlyLiked) {
      void emitNotification({
        recipientId: post.authorId,
        actor,
        type: 'like',
        targetId: post.postId,
        preview: post.content ? post.content.slice(0, 90) : `Liked your ${post.mediaType} post`,
      });
    }
    return !currentlyLiked;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `posts/${post.postId}/likes/${actor.userId}`);
  }
}

export async function togglePostBookmark(params: {
  post: PostItem;
  actor: UserPublic;
  currentlyBookmarked: boolean;
}): Promise<boolean> {
  const { post, actor, currentlyBookmarked } = params;
  const indexRef = doc(db, 'bookmarks_index', actor.userId, 'items', post.postId);
  const postRef = doc(db, 'posts', post.postId);

  const batch = writeBatch(db);
  if (currentlyBookmarked) {
    batch.delete(indexRef);
    batch.update(postRef, {
      bookmarksCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(indexRef, {
      userId: actor.userId,
      postId: post.postId,
      createdAt: serverTimestamp(),
    });
    batch.update(postRef, {
      bookmarksCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return !currentlyBookmarked;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `bookmarks_index/${actor.userId}/items/${post.postId}`);
  }
}

export async function addComment(params: {
  post: PostItem;
  author: UserPublic;
  content: string;
}): Promise<string> {
  const clean = params.content.trim().slice(0, 1500);
  if (!clean) throw new Error('Comment cannot be empty.');
  const commentId = makeSafeId('cmt');
  const batch = writeBatch(db);
  batch.set(doc(db, 'posts', params.post.postId, 'comments', commentId), {
    commentId,
    postId: params.post.postId,
    authorId: params.author.userId,
    authorName: params.author.displayName.slice(0, 60),
    authorHandle: params.author.handle.slice(0, 32),
    authorAvatarUrl: sanitizeSafeUrl(params.author.avatarUrl, true).slice(0, 600),
    content: clean,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'posts', params.post.postId), {
    commentsCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void emitNotification({
      recipientId: params.post.authorId,
      actor: params.author,
      type: 'comment',
      targetId: params.post.postId,
      preview: clean.slice(0, 110),
    });
    return commentId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `posts/${params.post.postId}/comments/${commentId}`);
  }
}

export async function removeComment(postId: string, commentId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'posts', postId, 'comments', commentId));
  batch.update(doc(db, 'posts', postId), {
    commentsCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `posts/${postId}/comments/${commentId}`);
  }
}

export async function toggleFollowUser(params: {
  actor: UserPublic;
  target: UserPublic;
  currentlyFollowing: boolean;
}): Promise<boolean> {
  const { actor, target, currentlyFollowing } = params;
  if (actor.userId === target.userId) return false;
  const followId = makeFollowId(actor.userId, target.userId);
  const followRef = doc(db, 'follows', followId);
  const batch = writeBatch(db);

  if (currentlyFollowing) {
    batch.delete(followRef);
    batch.update(doc(db, 'users_public', actor.userId), {
      followingCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users_public', target.userId), {
      followersCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(followRef, {
      followId,
      followerId: actor.userId,
      followingId: target.userId,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users_public', actor.userId), {
      followingCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users_public', target.userId), {
      followersCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    if (!currentlyFollowing) {
      void emitNotification({
        recipientId: target.userId,
        actor,
        type: 'follow',
        targetId: actor.userId,
        preview: `@${actor.handle} started following you`,
      });
    }
    return !currentlyFollowing;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `follows/${followId}`);
  }
}

export async function ensureConversation(
  currentUserId: string,
  peerUserId: string
): Promise<string> {
  const conversationId = makeConversationId(currentUserId, peerUserId);
  const convRef = doc(db, 'conversations', conversationId);
  const [participantA, participantB] = [currentUserId, peerUserId].sort();

  let existsAlready = false;
  try {
    const snap = await getDoc(convRef);
    existsAlready = snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `conversations/${conversationId}`);
  }

  if (!existsAlready) {
    try {
      await setDoc(convRef, {
        conversationId,
        participantA,
        participantB,
        lastMessageCipherPreview: 'No messages yet',
        lastMessageSenderId: '',
        isSelfVault: currentUserId === peerUserId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `conversations/${conversationId}`);
    }
  }

  return conversationId;
}

export async function sendEncryptedMessage(params: {
  sender: UserPublic;
  recipient: UserPublic;
  recipientPublicKeyJwk: EcdhPublicJwk;
  plaintext: string;
}): Promise<string> {
  const cleanText = params.plaintext.trim();
  if (!cleanText) throw new Error('Message cannot be empty.');
  const conversationId = await ensureConversation(params.sender.userId, params.recipient.userId);
  const messageId = makeSafeId('msg');

  const envelope = await encryptMessageForPeer({
    userId: params.sender.userId,
    conversationId,
    recipientId: params.recipient.userId,
    recipientPublicKeyJwk: params.recipientPublicKeyJwk,
    plaintext: cleanText,
  });

  const cipherPreview = `AES-256 · ${envelope.ciphertext.slice(0, 12)}…`;

  const batch = writeBatch(db);
  batch.set(doc(db, 'conversations', conversationId, 'messages', messageId), {
    messageId,
    conversationId,
    senderId: params.sender.userId,
    recipientId: params.recipient.userId,
    ciphertext: envelope.ciphertext,
    iv: envelope.iv,
    salt: envelope.salt,
    senderPublicKeyJwk: envelope.senderPublicKeyJwk,
    recipientPublicKeyJwk: envelope.recipientPublicKeyJwk,
    algorithm: envelope.algorithm,
    aad: envelope.aad,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'conversations', conversationId), {
    lastMessageCipherPreview: cipherPreview,
    lastMessageSenderId: params.sender.userId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    if (params.recipient.userId !== params.sender.userId) {
      void emitNotification({
        recipientId: params.recipient.userId,
        actor: params.sender,
        type: 'message',
        targetId: conversationId,
        preview: 'Sent an end-to-end encrypted message',
      });
    }
    return messageId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `conversations/${conversationId}/messages/${messageId}`);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function deleteNotificationItem(notificationId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notifications', notificationId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `notifications/${notificationId}`);
  }
}
