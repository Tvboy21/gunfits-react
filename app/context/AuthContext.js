'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  getRedirectResult,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

const AuthContext = createContext(null);
const INITIAL_ADMIN_EMAIL = 'gunfitsbrand@gmail.com';
const LEGACY_ADMIN_EMAIL = 'adrianogalo254@gmail.com';

function normalizeRole(role) {
  return typeof role === 'string' ? role.trim().toLowerCase() : 'user';
}

async function ensureUserProfile(currentUser, overrides = {}) {
  const userRef = doc(db, 'users', currentUser.uid);
  const userSnap = await getDoc(userRef);
  const existingData = userSnap.exists() ? userSnap.data() : {};
  const email = currentUser.email?.toLowerCase();
  const isInitialAdmin = email === INITIAL_ADMIN_EMAIL;
  const isLegacyAdmin = email === LEGACY_ADMIN_EMAIL;
  const existingRole = normalizeRole(existingData.role);
  const overrideRole = normalizeRole(overrides.role);
  const role = isInitialAdmin
    ? 'admin'
    : isLegacyAdmin
      ? 'user'
      : existingRole === 'user' && overrideRole !== 'user'
        ? overrideRole
        : existingRole;

  const nextProfile = {
    uid: currentUser.uid,
    email: currentUser.email,
    displayName: currentUser.displayName || existingData.displayName || overrides.displayName || 'User',
    role,
    updatedAt: new Date().toISOString(),
    ...(existingData.createdAt ? {} : { createdAt: new Date().toISOString() }),
    ...overrides,
    role,
  };

  await setDoc(userRef, nextProfile, { merge: true });
  return nextProfile;
}

async function sendWelcomeEmailIfNeeded(currentUser, name) {
  if (!currentUser?.email) return;

  const userRef = doc(db, 'users', currentUser.uid);
  const userSnap = await getDoc(userRef);
  const existingData = userSnap.exists() ? userSnap.data() : {};

  if (existingData.welcomeEmailSentAt) return;

  try {
    const response = await fetch('/api/send-welcome-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: currentUser.email,
        name: name || currentUser.displayName || 'there',
      }),
    });

    if (response.ok) {
      await setDoc(userRef, { welcomeEmailSentAt: new Date().toISOString() }, { merge: true });
    }
  } catch (error) {
    console.warn('Welcome email failed:', error);
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState('user');
  const [loading, setLoading] = useState(true);
  const auth = getAuth();

  useEffect(() => {
    let mounted = true;

    async function processRedirectResult() {
      try {
        const redirectResult = await getRedirectResult(auth);
        if (mounted && redirectResult?.user) {
          const profile = await ensureUserProfile(redirectResult.user, {
            displayName: redirectResult.user.displayName || 'Google User',
            role: 'user',
          });
          setRole(normalizeRole(profile.role));
          setUser(redirectResult.user);
          window.location.replace('/collections');
        }
      } catch (error) {
        console.error('Google redirect login failed:', error);
      }
    }

    processRedirectResult();

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);

      if (currentUser) {
        try {
          const profile = await ensureUserProfile(currentUser);
          setRole(normalizeRole(profile.role));
        } catch (error) {
          console.error('Failed to fetch user role:', error);
          setRole('user');
        }
      } else {
        setRole('user');
      }

      setLoading(false);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [auth]);

  const login = async (email, password) => {
    const { user: currentUser } = await signInWithEmailAndPassword(auth, email, password);
    const profile = await ensureUserProfile(currentUser, { displayName: currentUser.displayName || 'User' });
    setRole(normalizeRole(profile.role));
    await sendWelcomeEmailIfNeeded(currentUser, currentUser.displayName || 'there');
    return currentUser;
  };

  const signup = async (email, password, name) => {
    const { user: currentUser } = await createUserWithEmailAndPassword(auth, email, password);

    if (name) {
      await updateProfile(currentUser, { displayName: name });
    }

    await ensureUserProfile(currentUser, {
      displayName: name || currentUser.displayName || 'User',
      role: 'user',
    });

    await sendWelcomeEmailIfNeeded(currentUser, name || currentUser.displayName || 'there');
    return currentUser;
  };

  const loginWithGoogle = async () => {
    const provider = new GoogleAuthProvider();

    try {
      const { user: currentUser } = await signInWithPopup(auth, provider);

      await ensureUserProfile(currentUser, {
        displayName: currentUser.displayName || 'Google User',
        role: 'user',
      });

      await sendWelcomeEmailIfNeeded(currentUser, currentUser.displayName || 'there');
      return currentUser;
    } catch (error) {
      if (error?.message?.includes('window.open is not a function') || error?.code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, provider);
        return null;
      }
      throw error;
    }
  };

  const logout = async () => {
    await signOut(auth);
  };

  const value = useMemo(
    () => ({
      user,
      role,
      loading,
      isAdmin: role === 'admin',
      isPremium: role === 'premium' || role === 'admin',
      login,
      signup,
      loginWithGoogle,
      logout,
    }),
    [user, role, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}