import '../main';
import { Alpine } from '../alpine';
import { addTxn, removeTxn, txnsStore, updateTxn } from '../data/transactions';
import up from '../unpoly';
import { attachDatePicker, setPickerDate } from '../datepicker';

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
  cancel(): void;
  leave(): void;
  attachDate(): void;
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
    // Edit links pass the row id through up-context (the layer does not touch
    // the URL); a direct page load still reads ?id= from the address bar.
    const layer = up.layer.current;
    const context = (layer as unknown as { context?: { id?: string } }).context;
    const href = (layer.isRoot() ? null : layer.location?.href) ?? location.href;
    const id = context?.id ?? new URL(href, location.href).searchParams.get('id');
    if (!id) {
      // Local date, not UTC: an IST morning would otherwise default to yesterday.
      this.date = new Date().toLocaleDateString('en-CA');
      return;
    }
    const hydrate = () => {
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
    };
    if (txnsStore().loaded) {
      hydrate();
      return;
    }
    // Firestore data arrives async: hydrate once the store has it (a direct
    // load of manage.html?id=… must not claim "not found" before then).
    let done = false;
    Alpine.effect(() => {
      if (done || !txnsStore().loaded) return;
      done = true;
      hydrate();
    });
  },
  attachDate() {
    const el = (this as unknown as { $refs?: { dateInput?: HTMLInputElement } }).$refs?.dateInput;
    if (!el) return;
    attachDatePicker(el, {
      value: this.date,
      onChange: (iso) => {
        this.date = iso;
      },
    });
    // Firestore data (and the default date) can land after the picker exists.
    Alpine.effect(() => {
      const value = this.date;
      const picker = (el as unknown as { _flatpickr?: { input: HTMLInputElement } })._flatpickr;
      if (picker && picker.input.value !== value) {
        setPickerDate(picker as never, value);
      }
    });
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
      this.leave();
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
      this.leave();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Delete failed.';
      this.busy = false;
    }
  },
  /** Close the modal layer when open, else go back to the list page. */
  leave() {
    if (up.layer.current.isRoot()) location.href = './transactions.html';
    else up.layer.current.close();
  },
  cancel() {
    this.leave();
  },
}));
