import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * For a dialog window: moves the keyboard into it when it opens (to the first text box, or else the
 * first button that is not Close), keeps Tab inside it, and gives focus back when it closes.
 */
export function useDialogFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const all = () => [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    const first =
      dialog.querySelector<HTMLElement>('[autofocus]') ??
      all().find((el) => el.matches('input, textarea, select')) ??
      all().find((el) => !el.classList.contains('close')) ??
      all()[0];
    first?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const list = all();
      if (!list.length) return;
      const at = list.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && at <= 0) {
        event.preventDefault();
        list[list.length - 1].focus();
      } else if (!event.shiftKey && at === list.length - 1) {
        event.preventDefault();
        list[0].focus();
      } else if (at < 0) {
        event.preventDefault();
        list[0].focus();
      }
    };
    dialog.addEventListener('keydown', onKey);
    return () => {
      dialog.removeEventListener('keydown', onKey);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}
