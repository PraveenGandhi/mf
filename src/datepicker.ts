import flatpickr from 'flatpickr';
import 'flatpickr/dist/flatpickr.min.css';

export interface DatePicker {
  input: HTMLInputElement;
  setDate(value: string | Date | null, triggerChange?: boolean): void;
  destroy(): void;
}

/** ISO (Y-m-d) value formatting shared with the DB's date strings. */
export function isoDate(date: Date): string {
  return flatpickr.formatDate(date, 'Y-m-d');
}

/**
 * Attach a themed Flatpickr to an input. The input keeps its own value; the
 * callback receives ISO dates so callers can mirror them into app state.
 */
export function attachDatePicker(
  input: HTMLInputElement,
  options: { value?: string; onChange?: (iso: string) => void; altFormat?: string } = {},
): DatePicker {
  input.type = 'text';
  input.readOnly = true;
  return flatpickr(input, {
    dateFormat: 'Y-m-d',
    altInput: true,
    altFormat: options.altFormat ?? 'd M Y',
    allowInput: false,
    disableMobile: true,
    defaultDate: options.value || undefined,
    onChange: ([date]) => options.onChange?.(date ? isoDate(date) : ''),
  }) as unknown as DatePicker;
}

/** Programmatic update without firing onChange. */
export function setPickerDate(picker: DatePicker, iso: string): void {
  picker.setDate(iso || null, false);
}
