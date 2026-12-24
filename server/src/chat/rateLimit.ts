/**
 * Allows `limit` actions per key in ANY window of `windowMs`. It remembers the time
 * of each action, so waiting for "the next window" cannot be used to send a burst.
 */
export class SlidingRateLimit {
  private readonly times = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns 0 if the action is allowed, or how many seconds to wait. */
  hit(key: string): number {
    const now = this.now();
    if (this.times.size > 10_000) this.forgetOld(now);
    const recent = (this.times.get(key) ?? []).filter((t) => t > now - this.windowMs);
    this.times.set(key, recent);
    if (recent.length >= this.limit) {
      return Math.max(1, Math.ceil((recent[0]! + this.windowMs - now) / 1000));
    }
    recent.push(now);
    return 0;
  }

  private forgetOld(now: number): void {
    for (const [key, times] of this.times) {
      if (times.every((t) => t <= now - this.windowMs)) this.times.delete(key);
    }
  }
}
