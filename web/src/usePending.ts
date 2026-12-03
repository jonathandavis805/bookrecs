import { useCallback, useRef, useState } from "react";

// Runs one action per key at a time, so a second tap while a slow request is in flight is ignored.
// `busy(key)` returns what the running action is doing, for its button's label.
export function usePending() {
  const running = useRef(new Map<string, string>());
  const [pending, setPending] = useState<ReadonlyMap<string, string>>(running.current);
  const run = useCallback(async (key: string, action: () => Promise<unknown>, what = key) => {
    if (running.current.has(key)) return;
    running.current.set(key, what);
    setPending(new Map(running.current));
    try {
      await action();
    } finally {
      running.current.delete(key);
      setPending(new Map(running.current));
    }
  }, []);
  return { busy: (key: string) => pending.get(key), run };
}
