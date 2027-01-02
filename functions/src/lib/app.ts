import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { setGlobalOptions } from 'firebase-functions/v2';

initializeApp();

// All functions load the same scenario and rules bundle. Even a non-game
// endpoint can exceed the 256 MiB default during a cold start.
const BUNDLE_MEMORY = '512MiB';
setGlobalOptions({ region: 'us-central1', maxInstances: 10, memory: BUNDLE_MEMORY });

export const REPLAYS = { memory: BUNDLE_MEMORY } as const;

export const db = getFirestore();
export const adminAuth = getAuth();
export const now = () => FieldValue.serverTimestamp();
export const stamp = () => Timestamp.now();
export { FieldValue };
