import type { NextFunction, Request, Response } from "express";

/**
 * Fixed-window per-client limit, kept in memory.
 * shortcut: one process only; move to a shared store if Outbid ever runs on more than one machine.
 */
export function createRateLimiter(opts: { limit: number; windowMs: number; now?: () => number }) {
  const now = opts.now ?? Date.now;
  const hits = new Map<string, { count: number; resetAt: number }>();

  function take(key: string): { ok: boolean; retryAfterMs: number } {
    const t = now();
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
    }
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + opts.windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    return { ok: entry.count <= opts.limit, retryAfterMs: entry.resetAt - t };
  }

  function middleware(req: Request, res: Response, next: NextFunction): void {
    const { ok, retryAfterMs } = take(clientKey(req));
    if (ok) return next();
    res.setHeader("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
    res.status(429).json({ ok: false, error: "Too many requests. Try again shortly." });
  }

  return { take, middleware };
}

/** Fly's edge proxy sets Fly-Client-IP to the real client address; fall back to the socket address locally. */
export function clientKey(req: Request): string {
  const fly = req.get("fly-client-ip");
  return (fly && fly.trim()) || req.ip || req.socket.remoteAddress || "unknown";
}
