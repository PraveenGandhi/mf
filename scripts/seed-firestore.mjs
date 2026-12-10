#!/usr/bin/env node
// One-time import of the old app's transactions into Firestore:
//   GOOGLE_APPLICATION_CREDENTIALS=<service-account.json> \
//   node scripts/seed-firestore.mjs --uid <firebase-auth-uid>
// Source file scripts/transactions-seed.json is gitignored private data.
import { readFileSync } from 'node:fs';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const uid = args.includes('--uid') ? args[args.indexOf('--uid') + 1] : process.env.FIREBASE_UID;
if (!uid) {
  console.error('usage: node scripts/seed-firestore.mjs --uid <firebase-auth-uid>');
  process.exit(1);
}

const rows = JSON.parse(readFileSync('scripts/transactions-seed.json', 'utf8'));

initializeApp({ credential: applicationDefault() });
const db = getFirestore();

let batch = db.batch();
let pending = 0;
let total = 0;
const commit = async () => {
  if (pending) await batch.commit();
  batch = db.batch();
  pending = 0;
};

for (const row of rows) {
  batch.set(db.collection('users').doc(uid).collection('transactions').doc(String(row.id)), {
    date: row.date,
    scheme: row.scheme,
    amount: Number(row.amount),
    nav: Number(row.nav),
    units: Number(row.units),
    grossAmount: Number(row.gross_amount),
  });
  pending++;
  total++;
  if (pending === 400) await commit();
}
await commit();
console.log(`imported ${total} transactions for user ${uid}`);
