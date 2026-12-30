export interface TtlCacheOptions {
    maxEntries: number;
    ttlMs: number;
    bypassInTest?: boolean;
}

export interface GetOrLoadOptions<V> {
    ttlMs?: number;
    shouldCache?: (value: V) => boolean;
}

interface CacheEntry<V> {
    value: V;
    expiresAt: number;
}

export class TtlCache<K, V> {
    private readonly maxEntries: number;
    private readonly ttlMs: number;
    private readonly bypassInTest: boolean;
    private readonly entries = new Map<K, CacheEntry<V>>();
    private readonly inFlight = new Map<K, Promise<V>>();

    constructor(options: TtlCacheOptions) {
        this.maxEntries = Math.max(0, Math.floor(options.maxEntries));
        this.ttlMs = Math.max(0, Math.floor(options.ttlMs));
        this.bypassInTest = options.bypassInTest ?? false;
    }

    private isBypassed(): boolean {
        return this.bypassInTest && process.env.NODE_ENV === "test";
    }

    private readEntry(key: K): CacheEntry<V> | null {
        if (this.isBypassed()) return null;
        const entry = this.entries.get(key);
        if (!entry) return null;
        if (Date.now() >= entry.expiresAt) {
            this.entries.delete(key);
            return null;
        }
        // Promote to most-recently-used.
        this.entries.delete(key);
        this.entries.set(key, entry);
        return entry;
    }

    get(key: K): V | undefined {
        const entry = this.readEntry(key);
        return entry ? entry.value : undefined;
    }

    has(key: K): boolean {
        return this.readEntry(key) !== null;
    }

    set(key: K, value: V, ttlMs = this.ttlMs): void {
        if (this.isBypassed() || this.maxEntries <= 0 || ttlMs <= 0) return;

        if (this.entries.has(key)) {
            this.entries.delete(key);
        }
        this.entries.set(key, {
            value,
            expiresAt: Date.now() + ttlMs,
        });

        while (this.entries.size > this.maxEntries) {
            const oldestKey = this.entries.keys().next().value;
            if (oldestKey === undefined) break;
            this.entries.delete(oldestKey);
        }
    }

    delete(key: K): boolean {
        this.inFlight.delete(key);
        return this.entries.delete(key);
    }

    deleteByPrefix(prefix: string): number {
        let deleted = 0;
        for (const key of Array.from(this.entries.keys())) {
            if (typeof key === "string" && key.startsWith(prefix)) {
                this.entries.delete(key);
                deleted += 1;
            }
        }
        for (const key of Array.from(this.inFlight.keys())) {
            if (typeof key === "string" && key.startsWith(prefix)) {
                this.inFlight.delete(key);
            }
        }
        return deleted;
    }

    clear(): void {
        this.entries.clear();
        this.inFlight.clear();
    }

    get size(): number {
        return this.entries.size;
    }

    getOrLoad(key: K, loader: () => Promise<V>, options?: GetOrLoadOptions<V>): Promise<V> {
        if (this.isBypassed()) {
            return Promise.resolve().then(loader);
        }

        const cached = this.readEntry(key);
        if (cached) {
            return Promise.resolve(cached.value);
        }

        const pending = this.inFlight.get(key);
        if (pending) {
            return pending;
        }

        const effectiveTtlMs = options?.ttlMs ?? this.ttlMs;
        const shouldCache = options?.shouldCache;

        let rawPromise: Promise<V>;
        try {
            rawPromise = Promise.resolve(loader());
        } catch (err) {
            return Promise.reject(err);
        }

        const promise = rawPromise
            .then((value) => {
                // Only populate if this key was not invalidated while the load was in flight.
                if (this.inFlight.get(key) === promise && (!shouldCache || shouldCache(value))) {
                    this.set(key, value, effectiveTtlMs);
                }
                return value;
            })
            .finally(() => {
                if (this.inFlight.get(key) === promise) {
                    this.inFlight.delete(key);
                }
            });

        this.inFlight.set(key, promise);
        return promise;
    }
}
