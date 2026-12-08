import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '@/firebase-applet-config.json';

const appConfig = {
  ...firebaseConfig,
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || firebaseConfig.appId,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || firebaseConfig.authDomain,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseConfig.messagingSenderId,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || firebaseConfig.storageBucket
};
const firestoreDatabaseId =
  import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || firebaseConfig.firestoreDatabaseId;
const missingConfig = ['apiKey', 'appId', 'authDomain', 'messagingSenderId', 'projectId']
  .filter(key => !appConfig[key as keyof typeof appConfig]);

if (!firestoreDatabaseId) {
  throw new Error('Firebase is not configured. Set VITE_FIREBASE_FIRESTORE_DATABASE_ID in .env or firebase-applet-config.json.');
}

if (missingConfig.length > 0) {
  throw new Error(
    `Firebase is not configured. Set ${missingConfig.map(key => `VITE_FIREBASE_${key.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()}`).join(', ')} in .env or firebase-applet-config.json.`
  );
}

// Initialize Firebase App
const app = initializeApp(appConfig);

// Initialize Firestore with Database ID (Mandatory for AI Studio provisioned instance)
export const db = getFirestore(app, firestoreDatabaseId);

// Initialize Auth
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// Custom Error Handling adhering strictly to Firebase Integration Protocol
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  code: string | null;
  operationType: OperationType;
  collection: string | null;
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const rawCode = error && typeof error === 'object' && 'code' in error
    ? String(error.code)
    : null;
  const code = rawCode?.split('/').pop() || null;
  const collection = path?.split('/')[0] || null;
  const errInfo: FirestoreErrorInfo = {
    error: code === 'permission-denied'
      ? 'Firestore rejected the operation.'
      : 'Firestore operation failed.',
    code,
    operationType,
    collection
  };
  console.error('Firestore Error:', errInfo);

  if (code === 'permission-denied') {
    const verificationHint = collection === 'users'
      ? ' Confirm the institutional email is verified.'
      : '';
    throw new Error(
      `Firestore denied this ${operationType} operation on ${collection || 'the requested data'}. Check that the security rules are published to the configured database.${verificationHint}`
    );
  }

  if (code === 'unavailable') {
    throw new Error('Firestore is unavailable. Check your connection and try again.');
  }

  throw new Error(
    `Firestore ${operationType} failed${code ? ` (${code})` : ''}. Check your connection and database configuration.`
  );
}

// Initial Connection Test as required by Firebase skill
export async function testFirebaseConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : '';
    if (code === 'permission-denied') {
      return true;
    }
    if (code === 'unavailable' || (error instanceof Error && error.message.includes('the client is offline'))) {
      console.warn('Firebase client is offline or initializing.');
      return false;
    }
    throw error;
  }
}
