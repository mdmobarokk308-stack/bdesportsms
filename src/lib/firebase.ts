import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  setPersistence,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  UserCredential,
} from 'firebase/auth';
import { getFirestore, doc, setDoc } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const currentHost = typeof window !== 'undefined' && window.location.host ? window.location.host : '';
const effectiveAuthDomain =
  currentHost && !currentHost.includes('localhost') && !currentHost.includes('127.0.0.1')
    ? currentHost
    : firebaseConfig.authDomain;

const effectiveConfig = {
  ...firebaseConfig,
  authDomain: effectiveAuthDomain,
};

// Initialize Firebase App singleton
const app = getApps().length === 0 ? initializeApp(effectiveConfig) : getApp();
export const auth = getAuth(app);

// Explicitly configure local persistence to preserve auth state across redirects
if (typeof window !== 'undefined') {
  setPersistence(auth, indexedDBLocalPersistence).catch(() => {
    setPersistence(auth, browserLocalPersistence).catch(() => {});
  });
}

// Explicitly target the configured Firestore database instance
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

// Configure Google Auth Provider with strict account chooser prompt
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

/**
 * Initiates the Firebase Google Sign-In flow (popup with automatic redirect fallback for WebViews)
 */
export async function signInWithGoogleAuth(): Promise<UserCredential | null> {
  const isWebView =
    typeof navigator !== 'undefined' &&
    (/wv|Android.*Version\/[\d.]+.*Chrome\/[\d.]+/i.test(navigator.userAgent) ||
      (window as any).Android !== undefined ||
      (window as any).WebIntoApp !== undefined ||
      (window as any).AndroidNotification !== undefined);

  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (popupErr: any) {
    // CRITICAL: NEVER call signInWithRedirect in Android WebViews!
    // In Android WebViews (e.g. WebIntoApp APK), cross-origin redirects wipe sessionStorage,
    // throwing 'Unable to process request due to missing initial state' and crash.
    if (
      !isWebView &&
      (popupErr.code === 'auth/popup-blocked' ||
        popupErr.code === 'auth/operation-not-supported-in-this-environment' ||
        popupErr.code === 'auth/cancelled-popup-request')
    ) {
      console.log('Firebase popup blocked in browser, initiating redirect flow...');
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw popupErr;
  }
}

/**
 * Checks for a pending redirect result upon app return
 */
export async function checkRedirectAuthResult(): Promise<UserCredential | null> {
  try {
    return await getRedirectResult(auth);
  } catch (err: any) {
    console.warn('Firebase getRedirectResult check:', err?.message || err);
    return null;
  }
}

/**
 * Syncs user profile in Firestore conforming to zero-trust ABAC rules
 */
export async function syncUserToFirestore(user: {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}) {
  try {
    if (!user.uid) return;
    const userRef = doc(db, 'users', user.uid);
    await setDoc(
      userRef,
      {
        uid: user.uid,
        email: user.email || '',
        displayName: (user.displayName || user.email?.split('@')[0] || 'Player').slice(0, 100),
        photoURL: (user.photoURL || '').slice(0, 500),
        lastLogin: Date.now(),
      },
      { merge: true }
    );
  } catch (err: any) {
    console.warn('Firestore user sync warning (non-blocking):', err?.message || err);
  }
}
