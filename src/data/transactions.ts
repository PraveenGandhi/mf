import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
} from 'firebase/firestore';
import { Alpine } from '../alpine';
import { currentUser, getDb } from '../firebase';
import type { Txn } from '../types';
export interface TxnStore {
  list: Txn[];
  loaded: boolean;
  remove(id: string): void;
}

let store: TxnStore | null = null;

/** Idempotently create the txns store; safe to call at boot and per snapshot. */
function ensureStore(): TxnStore {
  if (!store) {
    Alpine.store('txns', {
      list: [] as Txn[],
      loaded: false,
      remove(id: string) {
        if (!window.confirm('Delete this transaction?')) return;
        void removeTxn(id);
      },
    });
    store = Alpine.store('txns') as TxnStore;
  }
  return store;
}

export function txnsStore(): TxnStore {
  return ensureStore();
}

/** Create the txns store synchronously at boot, before Alpine starts. */
export function registerTxnStore(): void {
  ensureStore();
}

function txnsCol(uid: string) {
  // Non-null: Firestore is initialized whenever a user session exists.
  return collection(getDb()!, 'users', uid, 'transactions');
}

function requireUid(): string {
  const user = currentUser();
  if (!user) throw new Error('Cannot change transactions while signed out.');
  return user.uid;
}

/** Live-subscribe the user's transactions; Firestore pushes changes into the store. */
export function subscribeTransactions(uid: string): void {
  const txnStore = ensureStore();
  onSnapshot(
    query(txnsCol(uid), orderBy('date', 'asc')),
    (snapshot) => {
      txnStore.list = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Txn, 'id'>),
      }));
      txnStore.loaded = true;
    },
    (error) => {
      console.error('transactions snapshot failed', error);
      txnStore.loaded = true;
    },
  );
}

export async function addTxn(txn: Omit<Txn, 'id'>): Promise<void> {
  await addDoc(txnsCol(requireUid()), txn);
}

export async function updateTxn(id: string, txn: Omit<Txn, 'id'>): Promise<void> {
  await updateDoc(doc(getDb()!, 'users', requireUid(), 'transactions', id), txn);
}

export async function removeTxn(id: string): Promise<void> {
  await deleteDoc(doc(getDb()!, 'users', requireUid(), 'transactions', id));
}
