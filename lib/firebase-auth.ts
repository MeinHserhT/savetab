'use client';

import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeAuth,
  getAuth,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  EmailAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  updatePassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  linkWithPopup,
  linkWithCredential,
  signInWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  deleteUser,
  type Auth,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

function resolveFirebaseRuntimeConfig() {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || firebaseConfig.apiKey;
  const authDomain =
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || firebaseConfig.authDomain;
  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || firebaseConfig.projectId;
  const storageBucket =
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim() || firebaseConfig.storageBucket;
  const messagingSenderId =
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    firebaseConfig.messagingSenderId;
  const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || firebaseConfig.appId;

  const hasCustomProjectEnv = Boolean(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim());
  const rawDatabaseId =
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID?.trim() ??
    (hasCustomProjectEnv ? '(default)' : firebaseConfig.firestoreDatabaseId);
  const databaseId =
    rawDatabaseId && rawDatabaseId !== '(default)' ? rawDatabaseId : undefined;

  return {
    config: {
      apiKey,
      authDomain,
      projectId,
      storageBucket,
      messagingSenderId,
      appId,
    },
    databaseId,
  };
}

const runtimeFirebase = resolveFirebaseRuntimeConfig();
export const firebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(runtimeFirebase.config);
export const firestoreDatabaseId = runtimeFirebase.databaseId;

function initClientAuth(): Auth {
  if (typeof window === 'undefined') {
    return getAuth(firebaseApp);
  }
  try {
    return initializeAuth(firebaseApp, {
      // Avoid browserLocalPersistence so auth tokens are never stored in localStorage.
      persistence: [indexedDBLocalPersistence, inMemoryPersistence],
    });
  } catch {
    return getAuth(firebaseApp);
  }
}

export const auth = initClientAuth();
export {
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  EmailAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  updatePassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  linkWithPopup,
  linkWithCredential,
  signInWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  deleteUser,
};
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
