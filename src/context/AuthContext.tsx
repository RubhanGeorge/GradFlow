import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { 
  User, 
  onAuthStateChanged, 
  signInWithPopup, 
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut as fbSignOut,
  sendEmailVerification,
  sendPasswordResetEmail,
  reload
} from 'firebase/auth';
import { doc, setDoc, serverTimestamp, getDoc, collection, onSnapshot } from 'firebase/firestore';
import { auth, googleProvider, db, handleFirestoreError, OperationType } from '../firebase/config';
import { BANGALORE_COLLEGE_DOMAINS, getCollegeName } from '../data/colleges';
import { UserProfile, WhitelistedDomain } from '../types';

interface ValidationResult {
  isValid: boolean;
  domain: string;
  isPersonalProvider: boolean;
  message?: string;
}

interface AuthContextType {
  currentUser: User | null;
  userProfile: UserProfile | null;
  loading: boolean;
  error: string | null;
  isAdmin: boolean;
  verificationPending: boolean;
  whitelistDomains: string[];
  whitelistedEntries: WhitelistedDomain[];
  isAuthorizedDomain: boolean;
  validateCollegeDomain: (email: string | null | undefined) => ValidationResult;
  loginWithGoogle: () => Promise<boolean>;
  signupWithEmail: (email: string, pass: string, name?: string, profile?: { branch?: string; year?: string; usn?: string }) => Promise<boolean>;
  loginWithEmail: (email: string, pass: string) => Promise<boolean>;
  resendVerificationEmail: () => Promise<boolean>;
  confirmEmailVerified: () => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
  saveStudentProfile: (profile: { branch: string; year: string; usn: string }) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
  setError: (err: string | null) => void;
}

export const PERSONAL_EMAIL_PROVIDERS = [
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'protonmail.com',
  'aol.com',
  'zoho.com',
  'ymail.com',
  'mail.com',
  'live.com',
  'msn.com'
];

export const RESTRICTED_ERROR_MESSAGE = 
  "Access Restricted: Please use your official institutional email address (e.g., yourname@cmrit.ac.in). Personal email providers like Gmail are not permitted.";

function getAuthErrorMessage(error: unknown, fallback: string): string {
  const code = error && typeof error === 'object' && 'code' in error
    ? String(error.code)
    : '';

  if (code === 'auth/unauthorized-domain') {
    const hostname = typeof window === 'undefined' ? 'this site' : window.location.hostname;
    return `Firebase Authentication has not authorized ${hostname}. Add this hostname under Authentication > Settings > Authorized domains.`;
  }

  return error instanceof Error ? error.message : fallback;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [verificationPending, setVerificationPending] = useState<boolean>(false);
  const pendingSignupRef = useRef<{ name?: string; profile?: { branch?: string; year?: string; usn?: string } }>({});

  // Dynamic Whitelist stored in Firestore 'whitelisted_domains'
  const [dynamicWhitelist, setDynamicWhitelist] = useState<string[]>(BANGALORE_COLLEGE_DOMAINS);
  const [hasLoadedWhitelist, setHasLoadedWhitelist] = useState(false);
  const [whitelistedEntries, setWhitelistedEntries] = useState<WhitelistedDomain[]>([]);

  // 1. Dynamic Firestore Listener for 'whitelisted_domains'
  useEffect(() => {
    let isMounted = true;
    try {
      const domainsCol = collection(db, 'whitelisted_domains');
      const unsubscribe = onSnapshot(domainsCol, async (snapshot) => {
        if (!isMounted) return;

        if (snapshot.empty) {
          setHasLoadedWhitelist(true);
          return;
        }

        const entries: WhitelistedDomain[] = [];
        const activeDomains = new Set<string>();
        const disabledDomains = new Set<string>();

        snapshot.docs.forEach((docSnap) => {
          const data = docSnap.data();
          const dom = (data.domain || docSnap.id).toLowerCase().trim();
          const status = data.status === 'disabled' ? 'disabled' : 'active';
          
          entries.push({
            domain: dom,
            collegeName: data.collegeName || getCollegeName(dom),
            status,
            addedAt: data.addedAt
          });

          if (status === 'active') {
            activeDomains.add(dom);
          } else {
            disabledDomains.add(dom);
          }
        });

        for (const domain of BANGALORE_COLLEGE_DOMAINS) {
          if (!disabledDomains.has(domain)) activeDomains.add(domain);
        }

        if (isMounted) {
          setHasLoadedWhitelist(true);
          setWhitelistedEntries(entries);
          setDynamicWhitelist([...activeDomains]);
        }
      }, (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'whitelisted_domains');
        } catch (reportedError) {
          setError(reportedError instanceof Error ? reportedError.message : 'Could not load approved college domains.');
        }
      });

      return () => {
        isMounted = false;
        unsubscribe();
      };
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, 'whitelisted_domains');
      } catch (reportedError) {
        setError(reportedError instanceof Error ? reportedError.message : 'Could not load approved college domains.');
      }
    }
  }, []);

  // Strict Validation: ONLY users with email addresses matching the whitelisted domains
  // ALL public/personal email domains (including @gmail.com, @yahoo.com, @outlook.com) MUST be strictly blocked
  const validateCollegeDomain = (email: string | null | undefined): ValidationResult => {
    if (!email) {
      return { isValid: false, domain: '', isPersonalProvider: false, message: 'Please enter an email address.' };
    }

    const lower = email.toLowerCase().trim();
    const parts = lower.split('@');
    if (parts.length !== 2 || !parts[1].includes('.')) {
      return { isValid: false, domain: '', isPersonalProvider: false, message: 'Please enter a valid email address.' };
    }

    const domain = parts[1].trim();

    // 1. Strict check: reject all public and personal email providers immediately
    if (PERSONAL_EMAIL_PROVIDERS.includes(domain)) {
      return {
        isValid: false,
        domain,
        isPersonalProvider: true,
        message: RESTRICTED_ERROR_MESSAGE
      };
    }

    // 2. Strict check against active Firestore whitelist (or default 50 college whitelist)
    const activeList = hasLoadedWhitelist ? dynamicWhitelist : BANGALORE_COLLEGE_DOMAINS;
    const isApproved = activeList.includes(domain);

    if (!isApproved) {
      return {
        isValid: false,
        domain,
        isPersonalProvider: false,
        message: RESTRICTED_ERROR_MESSAGE
      };
    }

    return { isValid: true, domain, isPersonalProvider: false };
  };

  // Sync user profile with Firestore users collection
  const syncUserMetadata = async (user: User, domain: string, customName?: string, profile?: { branch?: string; year?: string; usn?: string }) => {
    let operation = OperationType.GET;
    let path = `users/${user.uid}`;
    try {
      const userRef = doc(db, 'users', user.uid);
      const userDoc = await getDoc(userRef);
      const collegeName = getCollegeName(domain);

      const profileData = {
        uid: user.uid,
        email: user.email || '',
        collegeDomain: domain,
        collegeName,
        displayName: customName || user.displayName || `${collegeName} Student`,
        role: 'student',
        ...(profile?.branch ? { branch: profile.branch.trim() } : {}),
        ...(profile?.year ? { year: profile.year.trim() } : {}),
        ...(profile?.usn ? { usn: profile.usn.trim() } : {}),
        registeredAt: serverTimestamp(),
        lastLoginAt: serverTimestamp()
      };

      if (!userDoc.exists()) {
        operation = OperationType.CREATE;
        await setDoc(userRef, profileData, { merge: true });
      } else {
        operation = OperationType.UPDATE;
        await setDoc(userRef, {
          lastLoginAt: serverTimestamp(),
          ...(profile?.branch ? { branch: profile.branch.trim() } : {}),
          ...(profile?.year ? { year: profile.year.trim() } : {}),
          ...(profile?.usn ? { usn: profile.usn.trim() } : {})
        }, { merge: true });
      }

      const savedProfile = userDoc.exists() ? userDoc.data() : profileData;
      const activeProfile: UserProfile = {
        uid: user.uid,
        email: user.email || '',
        displayName: customName || user.displayName || savedProfile.displayName || `${collegeName} Student`,
        collegeDomain: domain,
        branch: savedProfile.branch,
        year: savedProfile.year,
        usn: savedProfile.usn,
        role: savedProfile.role === 'admin' ? 'admin' : 'student'
      };

      setUserProfile(activeProfile);
      operation = OperationType.GET;
      path = `admins/${user.uid}`;
      const adminSnapshot = await getDoc(doc(db, 'admins', user.uid));
      setIsAdmin(user.emailVerified && adminSnapshot.exists());
    } catch (err) {
      try {
        handleFirestoreError(err, operation, path);
      } catch (reportedError) {
        setError(reportedError instanceof Error ? reportedError.message : 'Could not save your student profile.');
        throw reportedError;
      }
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        const validation = validateCollegeDomain(user.email);
        if (validation.isValid) {
          setCurrentUser(user);
          if (!user.emailVerified) {
            setVerificationPending(true);
            setIsAdmin(false);
            setUserProfile(null);
            setLoading(false);
            return;
          }
          setVerificationPending(false);
          try {
            await syncUserMetadata(user, validation.domain, pendingSignupRef.current.name, pendingSignupRef.current.profile);
            pendingSignupRef.current = {};
            setError(null);
          } catch {
            // syncUserMetadata reports the Firestore failure to the UI.
          }
        } else {
          // Immediately reject non-college domain, force sign-out, clear state
          setError(validation.message || RESTRICTED_ERROR_MESSAGE);
          await fbSignOut(auth);
          setCurrentUser(null);
          setUserProfile(null);
          setIsAdmin(false);
        }
      } else {
        setCurrentUser(null);
        setUserProfile(null);
        setIsAdmin(false);
        setVerificationPending(false);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [dynamicWhitelist, hasLoadedWhitelist]);

  const loginWithGoogle = async (): Promise<boolean> => {
    setError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const email = result.user.email;
      const validation = validateCollegeDomain(email);

      if (!validation.isValid) {
        setError(validation.message || RESTRICTED_ERROR_MESSAGE);
        await fbSignOut(auth);
        setCurrentUser(null);
        setUserProfile(null);
        return false;
      }

      if (!result.user.emailVerified) {
        setError('Verify your institutional email before signing in.');
        await fbSignOut(auth);
        setCurrentUser(null);
        setUserProfile(null);
        return false;
      }

      await syncUserMetadata(result.user, validation.domain);
      return true;
    } catch (err: any) {
      console.error('Google Sign-In Error:', err);
      if (err.code === 'auth/popup-blocked') {
        setError('Popup was blocked by the browser. Please allow popups or use verified student email login.');
      } else if (err.code === 'auth/popup-closed-by-user') {
        setError('Sign-in cancelled. Please sign in with your college account.');
      } else {
        setError(getAuthErrorMessage(err, 'Failed to authenticate via Google.'));
      }
      return false;
    }
  };

  const signupWithEmail = async (email: string, pass: string, name?: string, profile?: { branch?: string; year?: string; usn?: string }): Promise<boolean> => {
    setError(null);
    const validation = validateCollegeDomain(email);
    if (!validation.isValid) {
      setError(validation.message || RESTRICTED_ERROR_MESSAGE);
      return false;
    }

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      await sendEmailVerification(cred.user);
      pendingSignupRef.current = { name, profile };
      setCurrentUser(cred.user);
      setVerificationPending(true);
      return true;
    } catch (err: any) {
      console.error('Email Signup Error:', err);
      if (err.code === 'auth/email-already-in-use') {
        setError('This institutional email is already registered. Please log in.');
      } else if (err.code === 'auth/weak-password') {
        setError('Password should be at least 6 characters.');
      } else {
        setError(getAuthErrorMessage(err, 'Failed to create student account.'));
      }
      return false;
    }
  };

  const loginWithEmail = async (email: string, pass: string): Promise<boolean> => {
    setError(null);
    const validation = validateCollegeDomain(email);
    if (!validation.isValid) {
      setError(validation.message || RESTRICTED_ERROR_MESSAGE);
      return false;
    }

    try {
      const cred = await signInWithEmailAndPassword(auth, email, pass);
      if (!cred.user.emailVerified) {
        setCurrentUser(cred.user);
        setVerificationPending(true);
        await sendEmailVerification(cred.user);
        setError('Verify your institutional email before signing in. A verification email has been sent.');
        return false;
      }
      setVerificationPending(false);
      await syncUserMetadata(cred.user, validation.domain);
      return true;
    } catch (err: any) {
      console.error('Email Login Error:', err);
      if (err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        setError('Invalid college email or password. Please check your credentials.');
      } else {
        setError(getAuthErrorMessage(err, 'Failed to sign in.'));
      }
      return false;
    }
  };

  const resendVerificationEmail = async (): Promise<boolean> => {
    if (!auth.currentUser || auth.currentUser.emailVerified) return false;
    try {
      await sendEmailVerification(auth.currentUser);
      setError(null);
      return true;
    } catch (err) {
      setError(getAuthErrorMessage(err, 'Could not resend verification email.'));
      return false;
    }
  };

  const confirmEmailVerified = async (): Promise<boolean> => {
    const user = auth.currentUser;
    if (!user) return false;
    try {
      await reload(user);
      if (!user.emailVerified) {
        setError('Your email is not verified yet. Open the message from Firebase and try again.');
        return false;
      }
      await user.getIdToken(true);
      const validation = validateCollegeDomain(user.email);
      if (!validation.isValid) return false;
      setVerificationPending(false);
      await syncUserMetadata(user, validation.domain, pendingSignupRef.current.name, pendingSignupRef.current.profile);
      pendingSignupRef.current = {};
      setError(null);
      return true;
    } catch (err) {
      setError(getAuthErrorMessage(err, 'Could not verify your email status.'));
      return false;
    }
  };

  const resetPassword = async (email: string): Promise<boolean> => {
    const validation = validateCollegeDomain(email);
    if (!validation.isValid) {
      setError(validation.message || RESTRICTED_ERROR_MESSAGE);
      return false;
    }

    try {
      await sendPasswordResetEmail(auth, email.trim());
      setError(null);
      return true;
    } catch (err) {
      setError(getAuthErrorMessage(err, 'Could not send password reset email.'));
      return false;
    }
  };

  const saveStudentProfile = async (profile: { branch: string; year: string; usn: string }): Promise<boolean> => {
    if (!currentUser?.emailVerified || !userProfile) {
      setError('Sign in with a verified institutional email to update your profile.');
      return false;
    }
    const savedFields = {
      branch: profile.branch.trim().slice(0, 50),
      year: profile.year.trim().slice(0, 20),
      usn: profile.usn.trim().slice(0, 20)
    };
    try {
      await setDoc(doc(db, 'users', currentUser.uid), savedFields, { merge: true });
      setUserProfile({ ...userProfile, ...savedFields });
      setError(null);
      return true;
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `users/${currentUser.uid}`);
      } catch (reportedError) {
        setError(reportedError instanceof Error ? reportedError.message : 'Could not save your student profile.');
      }
      return false;
    }
  };

  const logout = async () => {
    pendingSignupRef.current = {};
    setUserProfile(null);
    setCurrentUser(null);
    setIsAdmin(false);
    setVerificationPending(false);
    try {
      await fbSignOut(auth);
    } catch (err) {
      console.error('Sign-out error:', err);
    }
  };

  const clearError = () => setError(null);

  const isAuthorized = Boolean(
    (currentUser && currentUser.emailVerified && validateCollegeDomain(currentUser.email).isValid) ||
    (userProfile && currentUser?.emailVerified && validateCollegeDomain(userProfile.email).isValid)
  );

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userProfile,
        loading,
        error,
        isAdmin,
        verificationPending,
        whitelistDomains: dynamicWhitelist,
        whitelistedEntries,
        isAuthorizedDomain: isAuthorized,
        validateCollegeDomain,
        loginWithGoogle,
        signupWithEmail,
        loginWithEmail,
        resendVerificationEmail,
        confirmEmailVerified,
        resetPassword,
        saveStudentProfile,
        logout,
        clearError,
        setError
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
