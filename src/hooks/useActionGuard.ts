import { useCallback, useRef, useState } from 'react';

/**
 * Prevents double taps / duplicate async submissions from executing twice.
 */
export function useActionGuard() {
  const inFlightRef = useRef(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const run = useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (inFlightRef.current) return undefined;
    inFlightRef.current = true;
    setBusyKey(key);
    try {
      return await fn();
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  }, []);

  return {
    run,
    busyKey,
    isBusy: busyKey !== null,
  };
}
