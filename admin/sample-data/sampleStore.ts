/* Keeps sample data while the admin is open, so a change on one page is still there when you come back.
   A refresh starts again from the sample. Supabase replaces every use of this. */
import { useSyncExternalStore } from "react";

export function createSampleStore<Value>(makeFirstValue: () => Value) {
  let value: Value | null = null;
  const listeners = new Set<() => void>();
  const read = () => (value ??= makeFirstValue());
  const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

  return {
    useValue: () => useSyncExternalStore(listen, read),
    read,
    change(update: (current: Value) => Value) {
      value = update(read());
      listeners.forEach((listener) => listener());
    },
  };
}
