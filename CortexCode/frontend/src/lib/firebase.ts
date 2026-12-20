// Dynamic Lazy-Loaded Firebase Authentication Module
// Supports Google & GitHub OAuth via popup with automatic redirect fallback on popup-blocked,
// private GitHub email resolution, and account-exists-with-different-credential handling.

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "",
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID || ""
};

export interface FirebaseOAuthResult {
  user: {
    displayName: string;
    email: string;
    photoURL: string;
  };
  token: string;
  githubAccessToken?: string;
  googleAccessToken?: string;
}

let cachedAuthPromise: Promise<import("firebase/auth").Auth> | null = null;

async function getFirebaseAuthInstance() {
  if (!firebaseConfig.apiKey || !firebaseConfig.authDomain || !firebaseConfig.projectId) {
    throw new Error("Firebase OAuth is not configured (missing NEXT_PUBLIC_FIREBASE_API_KEY, AUTH_DOMAIN, or PROJECT_ID).");
  }
  if (cachedAuthPromise) {
    return cachedAuthPromise;
  }

  cachedAuthPromise = (async () => {
    const { initializeApp, getApps, getApp } = await import("firebase/app");
    const {
      initializeAuth,
      browserSessionPersistence,
      inMemoryPersistence,
      setPersistence,
      getAuth,
    } = await import("firebase/auth");

    const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

    let auth;
    try {
      auth = getAuth(app);
    } catch {
      auth = initializeAuth(app, {
        persistence: browserSessionPersistence,
      });
    }

    try {
      await setPersistence(auth, browserSessionPersistence);
    } catch {
      await setPersistence(auth, inMemoryPersistence);
    }

    return auth;
  })().catch((err) => {
    cachedAuthPromise = null;
    throw err;
  });

  return cachedAuthPromise;
}

async function resolveGitHubEmail(
  result: import("firebase/auth").UserCredential
): Promise<string> {
  const directEmail = result.user.email || result.user.providerData[0]?.email;
  if (directEmail) return directEmail;

  try {
    const { GithubAuthProvider } = await import("firebase/auth");
    const credential = GithubAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      const res = await fetch("https://api.github.com/user/emails", {
        headers: {
          Authorization: `Bearer ${credential.accessToken}`,
          Accept: "application/vnd.github+json",
        },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const emails = (await res.json()) as Array<{
          email: string;
          primary: boolean;
          verified: boolean;
        }>;
        const primary =
          emails.find((e) => e.primary && e.verified) ||
          emails.find((e) => e.verified) ||
          emails[0];
        if (primary?.email) return primary.email;
      }
    }
  } catch {
    // Do not fabricate synthetic emails
  }

  return "";
}

async function resolveGoogleEmail(
  result: import("firebase/auth").UserCredential
): Promise<string> {
  const direct =
    result.user.email ||
    result.user.providerData?.find((p) => Boolean(p?.email))?.email;
  if (direct) return direct;

  try {
    const { getAdditionalUserInfo, GoogleAuthProvider } = await import("firebase/auth");
    const info = getAdditionalUserInfo(result);
    const profileEmail = typeof info?.profile?.email === "string" ? info.profile.email : "";
    if (profileEmail) return profileEmail;

    const idTokenRes = await result.user.getIdTokenResult();
    const claimEmail = typeof idTokenRes?.claims?.email === "string" ? idTokenRes.claims.email : "";
    if (claimEmail) return claimEmail;

    const cred = GoogleAuthProvider.credentialFromResult(result);
    if (cred?.accessToken) {
      const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${cred.accessToken}` },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const profile = (await res.json()) as { email?: string };
        if (profile?.email) return profile.email;
      }
    }
  } catch {
    // Do not fabricate synthetic emails
  }
  return "";
}

async function formatOAuthResult(
  result: import("firebase/auth").UserCredential,
  isGitHub: boolean
): Promise<FirebaseOAuthResult> {
  const idToken = await result.user.getIdToken();
  const userEmail = isGitHub
    ? await resolveGitHubEmail(result)
    : await resolveGoogleEmail(result);

  if (!userEmail) {
    throw new Error("Selected account did not return a valid email address.");
  }

  let githubAccessToken: string | undefined;
  let googleAccessToken: string | undefined;
  if (isGitHub) {
    try {
      const { GithubAuthProvider } = await import("firebase/auth");
      githubAccessToken = GithubAuthProvider.credentialFromResult(result)?.accessToken || undefined;
    } catch {
      githubAccessToken = undefined;
    }
  } else {
    try {
      const { GoogleAuthProvider } = await import("firebase/auth");
      googleAccessToken = GoogleAuthProvider.credentialFromResult(result)?.accessToken || undefined;
    } catch {
      googleAccessToken = undefined;
    }
  }

  return {
    user: {
      displayName: result.user.displayName || userEmail.split("@")[0],
      email: userEmail,
      photoURL: result.user.photoURL || "",
    },
    token: idToken,
    ...(githubAccessToken ? { githubAccessToken } : {}),
    ...(googleAccessToken ? { googleAccessToken } : {}),
  };
}

function getFriendlyFirebaseError(code?: string, fallback?: string): string {
  switch (code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Sign-in window was closed before completing authentication.";
    case "auth/network-request-failed":
      return "Network error while contacting authentication provider. Please check your connection.";
    case "auth/operation-not-allowed":
      return "This OAuth provider is not enabled in Firebase Authentication settings.";
    case "auth/unauthorized-domain":
      return `This domain (${typeof window !== "undefined" ? window.location.hostname : "current host"}) is not authorized in Firebase Authentication. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
    case "auth/account-exists-with-different-credential":
      return "An account already exists with this email using a different sign-in provider (such as Google or Email). Please sign in with that provider.";
    case "auth/invalid-credential":
      if (fallback && fallback.includes("incorrect_client_credentials")) {
        return "GitHub OAuth client ID or secret in Firebase Console is invalid or expired. Update the GitHub provider credentials in Firebase Console, or sign in with Google / Email.";
      }
      return "Invalid OAuth credentials. Please try again or use another sign-in method.";
    default:
      return fallback || "Authentication failed. Please try again.";
  }
}

// Sign out of any cached Firebase session so OAuth always prompts for account selection
export async function signOutFirebase(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const { signOut } = await import("firebase/auth");
    const auth = await getFirebaseAuthInstance();
    await signOut(auth);
  } catch {
    // Ignore if Firebase auth is not initialized or already signed out
  }
}

// Check if returning from a signInWithRedirect OAuth flow
export async function checkFirebaseRedirectResult(): Promise<FirebaseOAuthResult | null> {
  if (typeof window === "undefined") return null;
  if (!firebaseConfig.apiKey) return null;
  try {
    const { getRedirectResult } = await import("firebase/auth");
    const auth = await getFirebaseAuthInstance();
    const result = await getRedirectResult(auth);
    if (!result) return null;
    const isGitHub = result.providerId === "github.com" ||
      result.user.providerData.some((p) => p.providerId === "github.com");
    return await formatOAuthResult(result, isGitHub);
  } catch (err: unknown) {
    const fbErr = err as { code?: string; message?: string };
    if (fbErr?.code === "auth/account-exists-with-different-credential") {
      throw new Error("An account already exists with the same email address using a different sign-in method.");
    }
    if (fbErr?.code === "auth/cancelled-popup-request" || fbErr?.code === "auth/popup-closed-by-user") {
      throw new Error("OAuth sign-in was cancelled.");
    }
    if (fbErr?.message) {
      throw new Error(fbErr.message);
    }
    return null;
  }
}

// Google Sign-In Provider
export async function signInWithGoogleFirebase(): Promise<FirebaseOAuthResult | null> {
  if (typeof window === "undefined") {
    throw new Error("Google Sign-In is only supported in browser environments");
  }

  try {
    const { GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut } = await import("firebase/auth");
    const auth = await getFirebaseAuthInstance();
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }

    const provider = new GoogleAuthProvider();
    provider.addScope("email");
    provider.addScope("profile");
    provider.setCustomParameters({ prompt: "select_account" });

    try {
      const result = await signInWithPopup(auth, provider);
      return await formatOAuthResult(result, false);
    } catch (popupErr: unknown) {
      const err = popupErr as { code?: string };
      if (err?.code === "auth/popup-blocked") {
        await signInWithRedirect(auth, provider);
        return null;
      }
      throw popupErr;
    }
  } catch (error: unknown) {
    const firebaseErr = error as { code?: string; message?: string };
    throw new Error(getFriendlyFirebaseError(firebaseErr?.code, firebaseErr?.message));
  }
}

// GitHub Sign-In Provider
export async function signInWithGitHubFirebase(options?: {
  includeRepoScope?: boolean;
}): Promise<FirebaseOAuthResult | null> {
  if (typeof window === "undefined") {
    throw new Error("GitHub Sign-In is only supported in browser environments");
  }

  try {
    const { GithubAuthProvider, signInWithPopup, signInWithRedirect, signOut } = await import("firebase/auth");
    const auth = await getFirebaseAuthInstance();
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }

    const provider = new GithubAuthProvider();
    provider.addScope("user:email");
    provider.addScope("read:user");
    if (options?.includeRepoScope) {
      provider.addScope("repo");
    }
    provider.setCustomParameters({ allow_signup: "true", prompt: "select_account" });

    try {
      const result = await signInWithPopup(auth, provider);
      return await formatOAuthResult(result, true);
    } catch (popupErr: unknown) {
      const err = popupErr as { code?: string };
      if (err?.code === "auth/popup-blocked") {
        await signInWithRedirect(auth, provider);
        return null;
      }
      throw popupErr;
    }
  } catch (error: unknown) {
    const firebaseErr = error as {
      code?: string;
      message?: string;
    };
    throw new Error(getFriendlyFirebaseError(firebaseErr?.code, firebaseErr?.message));
  }
}

export async function requestFcmPushToken(): Promise<string | null> {
  if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator)) {
    return null;
  }

  const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY?.trim();
  if (!vapidKey) {
    return null;
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return null;
  }

  const { initializeApp, getApps, getApp } = await import("firebase/app");
  const { getMessaging, getToken, isSupported } = await import("firebase/messaging");

  const supported = await isSupported().catch(() => false);
  if (!supported) return null;

  const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
  const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js");
  const messaging = getMessaging(app);
  const token = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: registration,
  });

  return token || null;
}

export async function subscribeForegroundPush(
  onPayload: (payload: { title?: string; body?: string; link?: string }) => void
): Promise<() => void> {
  if (typeof window === "undefined") return () => {};
  try {
    const { initializeApp, getApps, getApp } = await import("firebase/app");
    const { getMessaging, onMessage, isSupported } = await import("firebase/messaging");
    const supported = await isSupported().catch(() => false);
    if (!supported) return () => {};

    const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
    const messaging = getMessaging(app);
    return onMessage(messaging, (payload) => {
      onPayload({
        title: payload.notification?.title || payload.data?.title,
        body: payload.notification?.body || payload.data?.body,
        link: payload.data?.link,
      });
    });
  } catch {
    return () => {};
  }
}
