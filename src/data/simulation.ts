import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import type { SimTxn } from '../calc/simulation';
import { currentUser, getDb } from '../firebase';

/**
 * Read the CLI-generated simulation. Returns null when Firestore is
 * unavailable or the collection is empty, so the page can compute locally.
 */
export async function fetchStoredSimulation(): Promise<SimTxn[] | null> {
  const user = currentUser();
  const db = getDb();
  if (!user || !db) return null;
  try {
    const snapshot = await getDocs(
      query(collection(db, 'users', user.uid, 'simulationTransactions'), orderBy('date', 'asc')),
    );
    if (!snapshot.size) return null;
    return snapshot.docs.map((doc) => ({
      id: doc.id,
      ...(doc.data() as Omit<SimTxn, 'id'>),
    }));
  } catch (err) {
    console.error('stored simulation load failed', err);
    return null;
  }
}
