"use client";

import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef } from "react";

import { SESSION_READY_BOUND_MS } from "@/lib/sessionHandoffApply";

/**
 * CHAOS-14898: next-auth's update() does nothing while the provider is loading. A caller waits on the
 * provider's real state (`sessionReady`, false once the 15 s bound wins) and calls the update() of the
 * latest render (`update`; an older render's keeps `loading`).
 */
export function useReadySessionUpdate() {
    const { data: session, status, update } = useSession();
    const updateRef = useRef(update);
    const statusRef = useRef(status);
    const readyWaiters = useRef(new Set<() => void>());
    useEffect(() => {
        updateRef.current = update;
        statusRef.current = status;
        if (status === "loading") return;
        for (const ready of readyWaiters.current) ready();
        readyWaiters.current.clear();
    });
    const sessionReady = useCallback(
        (): Promise<boolean> =>
            statusRef.current !== "loading"
                ? Promise.resolve(true)
                : new Promise<boolean>((resolve) => {
                      const ready = () => {
                          clearTimeout(bound);
                          resolve(true);
                      };
                      const bound = setTimeout(() => {
                          readyWaiters.current.delete(ready);
                          resolve(false);
                      }, SESSION_READY_BOUND_MS);
                      readyWaiters.current.add(ready);
                  }),
        [],
    );
    const latestUpdate = useCallback(
        (...args: Parameters<typeof update>) => updateRef.current(...args),
        [],
    );
    return { session, status, update: latestUpdate, sessionReady };
}
