'use client';

export type FirebaseAuthModule = typeof import('./firebase-auth');
export type FirebaseModule = typeof import('./firebase');

let loadedAuthModule: FirebaseAuthModule | null = null;
let loadingAuthPromise: Promise<FirebaseAuthModule> | null = null;

let loadedModule: FirebaseModule | null = null;
let loadingPromise: Promise<FirebaseModule> | null = null;

export function getLoadedFirebaseAuth(): FirebaseAuthModule | null {
  return loadedAuthModule ?? loadedModule;
}

export function loadFirebaseAuth(): Promise<FirebaseAuthModule> {
  if (loadedAuthModule) {
    return Promise.resolve(loadedAuthModule);
  }
  if (loadedModule) {
    return Promise.resolve(loadedModule);
  }
  if (!loadingAuthPromise) {
    loadingAuthPromise = import('./firebase-auth')
      .then((mod) => {
        loadedAuthModule = mod;
        return mod;
      })
      .catch((error) => {
        loadingAuthPromise = null;
        throw error;
      });
  }
  return loadingAuthPromise;
}

export function getLoadedFirebase(): FirebaseModule | null {
  return loadedModule;
}

export function loadFirebase(): Promise<FirebaseModule> {
  if (loadedModule) {
    return Promise.resolve(loadedModule);
  }
  if (!loadingPromise) {
    loadingPromise = import('./firebase')
      .then((mod) => {
        loadedModule = mod;
        loadedAuthModule = mod;
        return mod;
      })
      .catch((error) => {
        loadingPromise = null;
        throw error;
      });
  }
  return loadingPromise;
}
