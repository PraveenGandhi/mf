import '../main';
import { Alpine } from '../alpine';
import { addTxn, removeTxn, txnsStore, updateTxn } from '../data/transactions';

interface TxnForm {
  id: string | null;
  date: string;
  scheme: number | '';
  amount: number | '';
  nav: number | '';
  units: number | '';
  grossAmount: number | '';
  busy: boolean;
  error: string;
  unitsTouched: boolean;
  grossTouched: boolean;
  init(): void;
  onAmount(): void;
  onNav(): void;
  onUnits(): void;
  onGross(): void;
  save(): Promise<void>;
  remove(): Promise<void>;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Units and gross amount default from amount/nav; manual edits are kept. */
Alpine.data('txnForm', (): TxnForm => ({
  id: null,
  date: '',
  scheme: '',
  amount: '',
  nav: '',
  units: '',
  grossAmount: '',
  busy: false,
  error: '',
  unitsTouched: false,
  grossTouched: false,
  init() {
    const id = new URLSearchParams(location.search).get('id');
    if (!id) {
      this.date = new Date().toISOString().slice(0, 10);
      return;
    }
    const txn = txnsStore().list.find((t) => t.id === id);
    if (!txn) {
      this.error = 'Transaction not found.';
      return;
    }
    this.id = txn.id;
    this.date = txn.date;
    this.scheme = txn.scheme;
    this.amount = txn.amount;
    this.nav = txn.nav;
    this.units = txn.units;
    this.grossAmount = txn.grossAmount;
    this.unitsTouched = true;
    this.grossTouched = true;
  },
  onAmount() {
    if (!this.grossTouched) this.grossAmount = this.amount;
    if (!this.unitsTouched && this.nav) this.units = round3(Number(this.amount) / Number(this.nav));
  },
  onNav() {
    if (!this.unitsTouched && this.nav && this.amount !== '') {
      this.units = round3(Number(this.amount) / Number(this.nav));
    }
  },
  onUnits() {
    this.unitsTouched = true;
  },
  onGross() {
    this.grossTouched = true;
  },
  async save() {
    this.error = '';
    if (
      !this.date ||
      this.scheme === '' ||
      this.amount === '' ||
      this.nav === '' ||
      this.units === '' ||
      this.grossAmount === ''
    ) {
      this.error = 'All fields are required.';
      return;
    }
    const txn = {
      date: this.date,
      scheme: Number(this.scheme),
      amount: Number(this.amount),
      nav: Number(this.nav),
      units: Number(this.units),
      grossAmount: Number(this.grossAmount),
    };
    this.busy = true;
    try {
      if (this.id) await updateTxn(this.id, txn);
      else await addTxn(txn);
      location.href = './transactions.html';
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Save failed.';
      this.busy = false;
    }
  },
  async remove() {
    if (!this.id) return;
    if (!window.confirm('Delete this transaction?')) return;
    this.busy = true;
    try {
      await removeTxn(this.id);
      location.href = './transactions.html';
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Delete failed.';
      this.busy = false;
    }
  },
}));
