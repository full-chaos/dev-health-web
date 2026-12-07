import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

// One proxy session read's scope: whether this read's jwt callback changed the session state (a
// refresh call of any outcome, an impersonation stop or end). It is per async context, so a refresh
// in one request never marks another request's read. Outside a scope the mark is a no-op.
const reads = new AsyncLocalStorage<{
    changed: boolean;
    held: boolean;
    heldCopies?: HeldCopies<unknown>;
    recheck?: () => Promise<boolean>;
}>();

/** The two session copies of a held read of a delegation: the one it carried in and the one its jwt step made. */
export type HeldCopies<T> = { carried: T; next: T };

/**
 * `changed` is false when the read was held (holdSessionWrite): its change must not reach the cookie. `held` is returned on its
 * own: a held read writes NO session cookie of any kind (no replacement and no deletion).
 */
export function runSessionRead<T>(
    read: () => Promise<T>,
): Promise<{ value: T; changed: boolean; held: boolean }> {
    const state: { changed: boolean; held: boolean; recheck?: () => Promise<boolean> } = {
        changed: false,
        held: false,
    };
    return reads.run(state, async () => {
        const value = await read();
        // CHAOS-15079: the replaced-session check runs again at the write, so a handoff that landed after
        // the read's first check (holdReplacedSessionWrite) still holds the write.
        if (state.changed && !state.held && state.recheck && (await state.recheck())) {
            state.held = true;
        }
        return { value, changed: state.changed && !state.held, held: state.held };
    });
}

/**
 * CHAOS-15079: the check a read repeats at its write (runSessionRead), registered by the jwt guard with the
 * session the read carried. Outside a read scope it is a no-op.
 */
export function recheckBeforeWrite(recheck: () => Promise<boolean>): void {
    const state = reads.getStore();
    if (state) state.recheck = recheck;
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
 * A held read of a delegation keeps both copies: the session callback picks one at its serve moment, with the clock reading
 * it also serves at (the gate never reads a time before the serve). Outside a read scope it is a no-op.
 */
export function keepHeldCopies<T>(copies: HeldCopies<T>): void {
    const state = reads.getStore();
    if (state) state.heldCopies = copies;
}

/** The held read's two copies (keepHeldCopies), or undefined for a read that was not held. */
export function heldCopies<T>(): HeldCopies<T> | undefined {
    return reads.getStore()?.heldCopies as HeldCopies<T> | undefined;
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
