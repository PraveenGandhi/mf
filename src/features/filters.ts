import { Alpine } from '../alpine';
import { attachDatePicker, setPickerDate } from '../datepicker';
import { filterStore } from '../stores';
import up from '../unpoly';

/** Flatpickr for the shared date-range filter, kept in sync with the store. */
up.compiler('.filter-bar', (host: HTMLElement) => {
  const from = host.querySelector<HTMLInputElement>('#filter-from');
  const to = host.querySelector<HTMLInputElement>('#filter-to');
  if (!from || !to) return () => {};

  const store = filterStore();
  const fromPicker = attachDatePicker(from, { value: store.startDate, onChange: (iso) => { filterStore().startDate = iso; } });
  const toPicker = attachDatePicker(to, { value: store.endDate, onChange: (iso) => { filterStore().endDate = iso; } });

  // Reset clears the store; mirror programmatic changes into the pickers.
  const stop = Alpine.effect(() => {
    const f = filterStore();
    void f.startDate;
    void f.endDate;
    if (fromPicker.input.value !== f.startDate) setPickerDate(fromPicker, f.startDate);
    if (toPicker.input.value !== f.endDate) setPickerDate(toPicker, f.endDate);
  });

  return () => {
    stop();
    fromPicker.destroy();
    toPicker.destroy();
  };
});
