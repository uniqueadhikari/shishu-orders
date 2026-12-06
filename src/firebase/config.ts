import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

export const OWNER_EMAIL = 'girimerina469@gmail.com';
export const MAX_ADMIN_EMAILS = 20;

export function isAuthorizedAdminEmail(
  email: string | null | undefined,
  partnerEmails: readonly string[] = []
): boolean {
  const normalized = email?.trim().toLowerCase() ?? '';
  if (!normalized) return false;
  if (normalized === OWNER_EMAIL) return true;
  return partnerEmails.some((entry) => entry.trim().toLowerCase() === normalized);
}

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
storage.maxUploadRetryTime = 5000;
storage.maxOperationRetryTime = 5000;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
