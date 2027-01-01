import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '@/src/lib/firebase';
import {
  getOrCreateIdentityKeyPair,
  rotateIdentityKeyPair,
  exportEncryptedKeyBackup,
  importEncryptedKeyBackup,
  KeyBackupBundle,
} from '@/src/lib/crypto';
import {
  DEFAULT_COVER_URL,
  EcdhPublicJwk,
  UserPrivate,
  UserPublic,
} from '@/src/types/relay';
import { normalizeHandle, sanitizeSafeUrl } from '@/src/lib/validation';

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  profile: UserPublic | null;
  privateSettings: UserPrivate | null;
  localPublicKeyJwk: EcdhPublicJwk | null;
  localFingerprint: string;
  keyMismatch: boolean;
  signingIn: boolean;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  updatePublicProfile: (updates: {
    displayName: string;
    handle: string;
    bio: string;
    location: string;
    website: string;
    avatarUrl: string;
    coverUrl: string;
    isDiscoverable: boolean;
  }) => Promise<void>;
  updatePrivateSettings: (
    updates: Partial<
      Pick<
        UserPrivate,
        | 'theme'
        | 'notifyLikes'
        | 'notifyComments'
        | 'notifyFollows'
        | 'notifyMessages'
        | 'keyBackupSaved'
      >
    >
  ) => Promise<void>;
  createKeyBackup: (passphrase: string) => Promise<KeyBackupBundle>;
  restoreKeyBackup: (bundle: KeyBackupBundle, passphrase: string) => Promise<void>;
  confirmRotateIdentityKey: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserPublic | null>(null);
  const [privateSettings, setPrivateSettings] = useState<UserPrivate | null>(null);
  const [localPublicKeyJwk, setLocalPublicKeyJwk] = useState<EcdhPublicJwk | null>(null);
  const [localFingerprint, setLocalFingerprint] = useState('');
  const [keyMismatch, setKeyMismatch] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const loadOrBootstrapUser = useCallback(async (user: User) => {
    const uid = user.uid;
    const identity = await getOrCreateIdentityKeyPair(uid);
    setLocalPublicKeyJwk(identity.publicKeyJwk);
    setLocalFingerprint(identity.fingerprint);

    const pubRef = doc(db, 'users_public', uid);
    const privRef = doc(db, 'users_private', uid);

    try {
      const pubSnap = await getDoc(pubRef);
      if (!pubSnap.exists()) {
        const displayName = (user.displayName || user.email?.split('@')[0] || 'Member').slice(0, 60);
        const emailPrefix = (user.email?.split('@')[0] || 'member').slice(0, 20);
        const handle = normalizeHandle(`${emailPrefix}_${uid.slice(0, 4)}`);
        const safePhoto = sanitizeSafeUrl(user.photoURL || '', false);

        const newPublic: Record<string, unknown> = {
          userId: uid,
          displayName,
          handle,
          bio: '',
          location: '',
          website: '',
          avatarUrl: safePhoto,
          coverUrl: DEFAULT_COVER_URL,
          ecdhPublicKeyJwk: identity.publicKeyJwk,
          keyFingerprint: identity.fingerprint,
          isDiscoverable: true,
          postsCount: 0,
          followersCount: 0,
          followingCount: 0,
          likesReceivedCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(pubRef, newPublic);
        const created = await getDoc(pubRef);
        setProfile(created.data() as UserPublic);
        setKeyMismatch(false);
      } else {
        const data = pubSnap.data() as UserPublic;
        if (!data.ecdhPublicKeyJwk || !data.keyFingerprint) {
          await updateDoc(pubRef, {
            ecdhPublicKeyJwk: identity.publicKeyJwk,
            keyFingerprint: identity.fingerprint,
            updatedAt: serverTimestamp(),
          });
          setProfile({
            ...data,
            ecdhPublicKeyJwk: identity.publicKeyJwk,
            keyFingerprint: identity.fingerprint,
          });
          setKeyMismatch(false);
        } else {
          setProfile(data);
          setKeyMismatch(data.keyFingerprint !== identity.fingerprint);
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users_public/${uid}`);
    }

    try {
      const privSnap = await getDoc(privRef);
      if (!privSnap.exists()) {
        const themeSaved =
          typeof localStorage !== 'undefined' && localStorage.getItem('relay_theme') === 'light'
            ? 'light'
            : 'dark';
        const newPriv: Record<string, unknown> = {
          userId: uid,
          email: (user.email || '').slice(0, 200),
          theme: themeSaved,
          notifyLikes: true,
          notifyComments: true,
          notifyFollows: true,
          notifyMessages: true,
          keyBackupSaved: false,
          updatedAt: serverTimestamp(),
        };
        await setDoc(privRef, newPriv);
        const createdPriv = await getDoc(privRef);
        setPrivateSettings(createdPriv.data() as UserPrivate);
      } else {
        setPrivateSettings(privSnap.data() as UserPrivate);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users_private/${uid}`);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          await loadOrBootstrapUser(user);
        } catch (err) {
          console.error('Failed to bootstrap profile:', err);
        }
      } else {
        setProfile(null);
        setPrivateSettings(null);
        setLocalPublicKeyJwk(null);
        setLocalFingerprint('');
        setKeyMismatch(false);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadOrBootstrapUser]);

  const refreshProfile = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const snap = await getDoc(doc(db, 'users_public', firebaseUser.uid));
      if (snap.exists()) setProfile(snap.data() as UserPublic);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users_public/${firebaseUser.uid}`);
    }
  }, [firebaseUser]);

  const signInWithGoogle = useCallback(async () => {
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const updatePublicProfile = useCallback(
    async (updates: {
      displayName: string;
      handle: string;
      bio: string;
      location: string;
      website: string;
      avatarUrl: string;
      coverUrl: string;
      isDiscoverable: boolean;
    }) => {
      if (!firebaseUser) throw new Error('Not signed in.');
      const uid = firebaseUser.uid;
      const sanitized = {
        displayName: updates.displayName.trim().slice(0, 60) || 'Member',
        handle: normalizeHandle(updates.handle),
        bio: updates.bio.trim().slice(0, 320),
        location: updates.location.trim().slice(0, 80),
        website: sanitizeSafeUrl(updates.website, false).slice(0, 240),
        avatarUrl: sanitizeSafeUrl(updates.avatarUrl, true).slice(0, 600),
        coverUrl: sanitizeSafeUrl(updates.coverUrl, true).slice(0, 600) || DEFAULT_COVER_URL,
        isDiscoverable: updates.isDiscoverable,
        updatedAt: serverTimestamp(),
      };
      try {
        await updateDoc(doc(db, 'users_public', uid), sanitized);
        await refreshProfile();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users_public/${uid}`);
      }
    },
    [firebaseUser, refreshProfile]
  );

  const updatePrivateSettings = useCallback(
    async (
      updates: Partial<
        Pick<
          UserPrivate,
          | 'theme'
          | 'notifyLikes'
          | 'notifyComments'
          | 'notifyFollows'
          | 'notifyMessages'
          | 'keyBackupSaved'
        >
      >
    ) => {
      if (!firebaseUser) return;
      const uid = firebaseUser.uid;
      try {
        await updateDoc(doc(db, 'users_private', uid), {
          ...updates,
          updatedAt: serverTimestamp(),
        });
        setPrivateSettings((prev) => (prev ? { ...prev, ...updates } : prev));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users_private/${uid}`);
      }
    },
    [firebaseUser]
  );

  const createKeyBackup = useCallback(
    async (passphrase: string) => {
      if (!firebaseUser) throw new Error('Not signed in.');
      const bundle = await exportEncryptedKeyBackup(firebaseUser.uid, passphrase);
      await updatePrivateSettings({ keyBackupSaved: true });
      return bundle;
    },
    [firebaseUser, updatePrivateSettings]
  );

  const restoreKeyBackup = useCallback(
    async (bundle: KeyBackupBundle, passphrase: string) => {
      if (!firebaseUser) throw new Error('Not signed in.');
      const identity = await importEncryptedKeyBackup(firebaseUser.uid, bundle, passphrase);
      setLocalPublicKeyJwk(identity.publicKeyJwk);
      setLocalFingerprint(identity.fingerprint);
      if (profile && profile.keyFingerprint === identity.fingerprint) {
        setKeyMismatch(false);
      } else {
        await updateDoc(doc(db, 'users_public', firebaseUser.uid), {
          ecdhPublicKeyJwk: identity.publicKeyJwk,
          keyFingerprint: identity.fingerprint,
          updatedAt: serverTimestamp(),
        });
        await refreshProfile();
        setKeyMismatch(false);
      }
    },
    [firebaseUser, profile, refreshProfile]
  );

  const confirmRotateIdentityKey = useCallback(async () => {
    if (!firebaseUser) throw new Error('Not signed in.');
    const identity = await rotateIdentityKeyPair(firebaseUser.uid);
    setLocalPublicKeyJwk(identity.publicKeyJwk);
    setLocalFingerprint(identity.fingerprint);
    await updateDoc(doc(db, 'users_public', firebaseUser.uid), {
      ecdhPublicKeyJwk: identity.publicKeyJwk,
      keyFingerprint: identity.fingerprint,
      updatedAt: serverTimestamp(),
    });
    await refreshProfile();
    setKeyMismatch(false);
  }, [firebaseUser, refreshProfile]);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        firebaseUser,
        profile,
        privateSettings,
        localPublicKeyJwk,
        localFingerprint,
        keyMismatch,
        signingIn,
        signInWithGoogle,
        signOutUser,
        updatePublicProfile,
        updatePrivateSettings,
        createKeyBackup,
        restoreKeyBackup,
        confirmRotateIdentityKey,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
