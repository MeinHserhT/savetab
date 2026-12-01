'use client';

export type FirebaseModule = typeof import('./firebase');

let loadedModule: FirebaseModule | null = null;
let loadingPromise: Promise<FirebaseModule> | null = null;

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
        return mod;
      })
      .catch((error) => {
        loadingPromise = null;
        throw error;
      });
  }
  return loadingPromise;
}
