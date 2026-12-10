import { createHash } from "node:crypto";

// Test support for CHAOS-14884: an in-memory stand-in for the Valkey calls of src/lib/sessionSupersede.ts
// (SET key value EX seconds, EXISTS key), with expiry on the clock. Use from a vi.mock("@/lib/redis") factory.
export type SupersedeValkey = {
    store: Map<string, { value: string; expiresAt: number; seconds: number }>;
    client: {
        /** ioredis: the connection state; the refusal mark is written on a ready connection only. */
        status: string;
        set: (key: string, value: string, ex: string, seconds: number) => Promise<string>;
        exists: (key: string) => Promise<number>;
    };
};

export function supersedeValkey(): SupersedeValkey {
    const store: SupersedeValkey["store"] = new Map();
    return {
        store,
        client: {
            status: "ready",
            async set(key, value, ex, seconds) {
                if (ex !== "EX") throw new Error(`unexpected SET option ${ex}`);
                store.set(key, { value, expiresAt: Date.now() + seconds * 1000, seconds });
                return "OK";
            },
            async exists(key) {
                return (store.get(key)?.expiresAt ?? 0) > Date.now() ? 1 : 0;
            },
        },
    };
}

/** The key the replacing routes write for a session id: a hash, never the id. */
export const supersededKey = (sid: string): string =>
    `web:session-superseded:${createHash("sha256").update(sid).digest("hex")}`;
