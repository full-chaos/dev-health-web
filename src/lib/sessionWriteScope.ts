import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

// One proxy session read's scope: whether this read's jwt callback changed the session state (a
// refresh call of any outcome, an impersonation stop or end). It is per async context, so a refresh
// in one request never marks another request's read. Outside a scope the mark is a no-op.
const reads = new AsyncLocalStorage<{ changed: boolean; held: boolean; heldAt?: number }>();

/** `changed` is false when the read was held (holdSessionWrite): its change must not reach the cookie. */
export function runSessionRead<T>(read: () => Promise<T>): Promise<{ value: T; changed: boolean }> {
    const state = { changed: false, held: false };
    return reads.run(state, async () => {
        const value = await read();
        return { value, changed: state.changed && !state.held };
    });
}

/**
 * CHAOS-14884: this read writes no session cookie, whatever it changed: it carries a session that a
 * switch, a password change or onboarding replaced a moment ago. Outside a read scope it is a no-op.
 */
export function holdSessionWrite(): void {
    const state = reads.getStore();
    if (state) state.held = true;
}

/**
 * The one timestamp of a held read: the 14884 hold chooses the copy it answers with at it, and the session callback
 * serves at it, so the choice and the serve gate read one clock. Outside a read scope it is a no-op.
 */
export function keepHeldReadTime(at: number): void {
    const state = reads.getStore();
    if (state) state.heldAt = at;
}

/** The held read's timestamp (keepHeldReadTime), or undefined for a read that was not held. */
export function heldReadTime(): number | undefined {
    return reads.getStore()?.heldAt;
}

export function markSessionChanged(): void {
    const state = reads.getStore();
    if (state) state.changed = true;
}

/**
 * Whether this read already changed the session. Once it has, the read does no further optional network
 * step (the impersonation status read, the periodic validation): they run on the next read, so a slow one
 * cannot push this read past the proxy deadline and lose the change. False outside a proxy read.
 */
export function sessionChangedInThisRead(): boolean {
    return reads.getStore()?.changed ?? false;
}

/** Whether this code runs inside a session read (the GET route or the proxy read). */
export function inSessionRead(): boolean {
    return reads.getStore() !== undefined;
}
