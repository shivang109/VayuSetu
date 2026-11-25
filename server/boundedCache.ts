/**
 * Minimal bounded cache with per-entry TTL and least-recently-used eviction.
 *
 * Relies on Map insertion order: every read or write moves the key to the end, so the
 * first key is always the least recently used. All operations are O(1), so the cache can
 * safely sit on the request path.
 */
export class BoundedTtlCache<V> {
  private readonly store = new Map<string, { expiresAt: number; value: V }>();

  constructor(private readonly maxEntries: number) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error('BoundedTtlCache maxEntries must be a positive integer.');
    }
  }

  get(key: string, now: number = Date.now()): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs: number, now: number = Date.now()): void {
    this.store.delete(key);
    this.store.set(key, { expiresAt: now + ttlMs, value });
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next();
      if (oldest.done) break;
      this.store.delete(oldest.value);
    }
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
