import { E2EE_ALGORITHM, EcdhPublicJwk } from '@/src/types/relay';

const DB_NAME = 'relay_e2ee_keystore_v1';
const STORE_NAME = 'identity_keys';
const PBKDF2_ITERATIONS = 600_000;

interface StoredIdentity {
  userId: string;
  publicKeyJwk: EcdhPublicJwk;
  privateKeyJwk: JsonWebKey;
  fingerprint: string;
  createdAt: number;
}

export interface EncryptedEnvelope {
  ciphertext: string;
  iv: string;
  salt: string;
  senderPublicKeyJwk: EcdhPublicJwk;
  recipientPublicKeyJwk: EcdhPublicJwk;
  algorithm: typeof E2EE_ALGORITHM;
  aad: string;
}

export interface KeyBackupBundle {
  version: 1;
  cipher: 'PBKDF2-SHA384+AES-256-GCM';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  fingerprint: string;
  createdAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sanitizePublicJwk(jwk: JsonWebKey): EcdhPublicJwk {
  return {
    kty: jwk.kty || 'EC',
    crv: jwk.crv || 'P-384',
    x: jwk.x || '',
    y: jwk.y || '',
  };
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'userId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readStoredIdentity(userId: string): Promise<StoredIdentity | null> {
  try {
    const db = await openKeyDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(userId);
      req.onsuccess = () => resolve((req.result as StoredIdentity) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function writeStoredIdentity(record: StoredIdentity): Promise<void> {
  const db = await openKeyDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function computePublicKeyFingerprint(jwk: EcdhPublicJwk): Promise<string> {
  const canonical = JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  });
  const encoded = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  // Format as 8 groups of 4 hex chars (128-bit display safety number)
  return hex.slice(0, 32).match(/.{1,4}/g)?.join(' ') || hex.slice(0, 32);
}

export async function computeCombinedSafetyNumber(
  jwkA: EcdhPublicJwk,
  jwkB: EcdhPublicJwk
): Promise<string> {
  const fpA = await computePublicKeyFingerprint(jwkA);
  const fpB = await computePublicKeyFingerprint(jwkB);
  const ordered = [fpA, fpB].sort().join('|');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ordered));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return hex.slice(0, 40).match(/.{1,5}/g)?.join(' ') || hex.slice(0, 40);
}

export async function getOrCreateIdentityKeyPair(userId: string): Promise<StoredIdentity> {
  const existing = await readStoredIdentity(userId);
  if (existing && existing.publicKeyJwk?.x && existing.privateKeyJwk?.d) {
    return existing;
  }

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-384' },
    true,
    ['deriveBits']
  );

  const publicKeyJwk = sanitizePublicJwk(await crypto.subtle.exportKey('jwk', pair.publicKey));
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const fingerprint = await computePublicKeyFingerprint(publicKeyJwk);

  const record: StoredIdentity = {
    userId,
    publicKeyJwk,
    privateKeyJwk,
    fingerprint,
    createdAt: Date.now(),
  };

  await writeStoredIdentity(record);
  return record;
}

export async function rotateIdentityKeyPair(userId: string): Promise<StoredIdentity> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-384' },
    true,
    ['deriveBits']
  );
  const publicKeyJwk = sanitizePublicJwk(await crypto.subtle.exportKey('jwk', pair.publicKey));
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const fingerprint = await computePublicKeyFingerprint(publicKeyJwk);
  const record: StoredIdentity = {
    userId,
    publicKeyJwk,
    privateKeyJwk,
    fingerprint,
    createdAt: Date.now(),
  };
  await writeStoredIdentity(record);
  return record;
}

async function deriveAesKey(
  myPrivateKeyJwk: JsonWebKey,
  peerPublicKeyJwk: EcdhPublicJwk,
  salt: Uint8Array<ArrayBuffer>,
  conversationId: string
): Promise<CryptoKey> {
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    myPrivateKeyJwk,
    { name: 'ECDH', namedCurve: 'P-384' },
    false,
    ['deriveBits']
  );
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    sanitizePublicJwk(peerPublicKeyJwk),
    { name: 'ECDH', namedCurve: 'P-384' },
    false,
    []
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: publicKey },
    privateKey,
    384
  );

  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-384',
      salt,
      info: new TextEncoder().encode(`relay-e2ee-v1:${conversationId}`),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptMessageForPeer(params: {
  userId: string;
  conversationId: string;
  recipientId: string;
  recipientPublicKeyJwk: EcdhPublicJwk;
  plaintext: string;
}): Promise<EncryptedEnvelope> {
  const identity = await getOrCreateIdentityKeyPair(params.userId);
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const aad = `${params.conversationId}|${params.userId}|${params.recipientId}`;

  const peerPub = sanitizePublicJwk(params.recipientPublicKeyJwk);
  const aesKey = await deriveAesKey(
    identity.privateKeyJwk,
    peerPub,
    salt,
    params.conversationId
  );

  const encrypted = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: new TextEncoder().encode(aad),
      tagLength: 128,
    },
    aesKey,
    new TextEncoder().encode(params.plaintext)
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
    senderPublicKeyJwk: identity.publicKeyJwk,
    recipientPublicKeyJwk: peerPub,
    algorithm: E2EE_ALGORITHM,
    aad,
  };
}

export async function decryptMessageFromEnvelope(params: {
  userId: string;
  conversationId: string;
  senderId: string;
  ciphertext: string;
  iv: string;
  salt: string;
  senderPublicKeyJwk: EcdhPublicJwk;
  recipientPublicKeyJwk: EcdhPublicJwk;
  aad: string;
}): Promise<string | null> {
  const identity = await readStoredIdentity(params.userId);
  if (!identity) return null;

  try {
    const peerPublicKeyJwk =
      params.senderId === params.userId
        ? params.recipientPublicKeyJwk
        : params.senderPublicKeyJwk;

    const aesKey = await deriveAesKey(
      identity.privateKeyJwk,
      peerPublicKeyJwk,
      base64ToBytes(params.salt),
      params.conversationId
    );

    const decrypted = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(params.iv),
        additionalData: new TextEncoder().encode(params.aad),
        tagLength: 128,
      },
      aesKey,
      base64ToBytes(params.ciphertext)
    );

    return new TextDecoder().decode(decrypted);
  } catch {
    return null;
  }
}

export async function exportEncryptedKeyBackup(
  userId: string,
  passphrase: string
): Promise<KeyBackupBundle> {
  if (passphrase.length < 8) {
    throw new Error('Backup passphrase must be at least 8 characters long.');
  }
  const identity = await getOrCreateIdentityKeyPair(userId);
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));

  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  const wrappingKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-384',
      salt,
      iterations: PBKDF2_ITERATIONS,
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );

  const payload = JSON.stringify({
    userId: identity.userId,
    publicKeyJwk: identity.publicKeyJwk,
    privateKeyJwk: identity.privateKeyJwk,
    fingerprint: identity.fingerprint,
  });

  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    wrappingKey,
    new TextEncoder().encode(payload)
  );

  return {
    version: 1,
    cipher: 'PBKDF2-SHA384+AES-256-GCM',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    fingerprint: identity.fingerprint,
    createdAt: new Date().toISOString(),
  };
}

export async function importEncryptedKeyBackup(
  expectedUserId: string,
  bundle: KeyBackupBundle,
  passphrase: string
): Promise<StoredIdentity> {
  if (!bundle || bundle.version !== 1 || !bundle.ciphertext || !bundle.salt || !bundle.iv) {
    throw new Error('Invalid backup file format.');
  }
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const wrappingKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-384',
      salt: base64ToBytes(bundle.salt),
      iterations: bundle.iterations || PBKDF2_ITERATIONS,
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(bundle.iv), tagLength: 128 },
    wrappingKey,
    base64ToBytes(bundle.ciphertext)
  );
  const parsed = JSON.parse(new TextDecoder().decode(decrypted)) as StoredIdentity;
  if (parsed.userId !== expectedUserId) {
    throw new Error('This backup belongs to a different account.');
  }
  const record: StoredIdentity = {
    userId: expectedUserId,
    publicKeyJwk: sanitizePublicJwk(parsed.publicKeyJwk),
    privateKeyJwk: parsed.privateKeyJwk,
    fingerprint: await computePublicKeyFingerprint(parsed.publicKeyJwk),
    createdAt: Date.now(),
  };
  await writeStoredIdentity(record);
  return record;
}
