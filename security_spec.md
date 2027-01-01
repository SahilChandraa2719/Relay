# Relay Security Specification

## 1. Data Invariants
1. **Strict PII Isolation**: Emails and notification preferences live exclusively in `users_private/{userId}` and can only be read/written by `request.auth.uid == userId`. `users_public/{userId}` contains zero email/phone/address fields.
2. **Verified Authenticated Access**: Every write requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Immutable Identity & Timestamps**: `userId`, `authorId`, `followerId`, `followingId`, `senderId`, `recipientId`, `participantA`, `participantB`, and `createdAt` cannot be modified after creation. All `createdAt` / `updatedAt` fields must equal `request.time`.
4. **Zero-Plaintext Messaging**: Every message in `conversations/{id}/messages/{msgId}` must use `algorithm == "ECDH-P384+HKDF-SHA384+AES-256-GCM"`, supply `ciphertext`, `iv`, `salt`, `senderPublicKeyJwk`, and `recipientPublicKeyJwk`, and is readable/listable exclusively by `participantA` or `participantB`.
5. **No Blanket Queries**: Every `allow list` validates `resource.data` against caller identity or explicit visibility (`isDiscoverable == true`, `visibility == "public"`, `recipientId == request.auth.uid`, etc.).
6. **Path & Size Hardening**: Every document ID matches `^[a-zA-Z0-9_\-]+$` (<= 260 chars for composite IDs, <= 128 chars otherwise). Every string and array enforces explicit size bounds.

## 2. The Dirty Dozen Adversarial Payloads
1. **Email Leak on Public Profile**: Attacker injects `email: "victim@example.com"` into `users_public/{uid}`. Rejected by `hasOnly(...)`.
2. **Cross-User Private Profile Read**: Attacker reads `users_private/{victimUid}`. Rejected by `isOwner(userId)`.
3. **Post Author Spoofing**: Attacker creates post with `authorId: victimUid`. Rejected by `data.authorId == request.auth.uid`.
4. **Timestamp Forgery**: Attacker creates post with backdated `createdAt`. Rejected by `incoming().createdAt == request.time`.
5. **Shadow Ghost Field on Update**: Attacker updates post with `isVerified: true`. Rejected by `affectedKeys().hasOnly(...)` + `isValidPost()`.
6. **Unbounded Tag Array Poisoning**: Attacker posts 500 tags. Rejected by `data.tags.size() <= 8`.
7. **ID Poisoning**: Attacker targets `/posts/<1500_char_junk>`. Rejected by `isValidId(postId)`.
8. **Eavesdrop Encrypted Message**: Third party reads/lists `/conversations/{a__b}/messages`. Rejected by `isConversationParticipant(conversationId)`.
9. **Downgrade Cipher Suite**: Attacker sends message with `algorithm: "plaintext"`. Rejected by strict enum check.
10. **Fake Follow Edge**: Attacker creates follow with `followerId: victimUid`. Rejected by `data.followerId == request.auth.uid`.
11. **Notification Tampering**: Attacker reads or deletes another user's notification. Rejected by `resource.data.recipientId == request.auth.uid`.
12. **Blanket Query Scraping**: Attacker lists `users_public` without `where('isDiscoverable', '==', true)` or lists `posts` containing `visibility == "private"`. Rejected by rule-side `resource.data` checks.
