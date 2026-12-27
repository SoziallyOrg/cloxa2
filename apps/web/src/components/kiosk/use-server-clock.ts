import { useEffect, useState } from "react";

const TICK_MS = 1000;
const minute = (ms: number) => Math.floor(ms / 60_000);

/**
 * The server's time, kept going by the tablet between two refreshes (its own clock may be
 * wrong). For a component that stays mounted: it counts from the moment the page arrived.
 * Renders again only when the minute changes.
 */
export function useServerClock(serverNow: number): Date {
  const [now, setNow] = useState(serverNow);
  const [base, setBase] = useState(serverNow);
  if (base !== serverNow) {
    setBase(serverNow);
    setNow(serverNow);
  }
  useEffect(() => {
    const start = performance.now();
    const id = window.setInterval(() => {
      const next = serverNow + performance.now() - start;
      setNow((shown) => (minute(shown) === minute(next) ? shown : next));
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [serverNow]);
  return new Date(now);
}
