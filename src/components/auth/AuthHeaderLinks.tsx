"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { CTA_LABELS } from "@/lib/design/cta";
import {
    appendCallbackUrl,
    isInviteAcceptTarget,
    safePostLoginRedirect,
} from "@/lib/post-login-redirect";

/**
 * CHAOS-14917: the invite link this auth page belongs to, when it is one: the invite page itself, or a
 * sign-in / sign-up URL whose callback is the invite. Only a value safePostLoginRedirect passes.
 */
export function inviteCallbackOf(
    pathname: string | null,
    params: URLSearchParams | null,
): string | undefined {
    const token = pathname === "/accept-invite" ? params?.get("token") : null;
    const target = safePostLoginRedirect(
        token
            ? `/accept-invite?${new URLSearchParams({ token }).toString()}`
            : params?.get("callbackUrl"),
    );
    return isInviteAcceptTarget(target) ? target : undefined;
}

function HeaderAuthLinks({ callbackUrl }: { callbackUrl?: string }) {
    return (
        <>
            <Link
                href={appendCallbackUrl("/auth/signin", callbackUrl)}
                className="text-sm text-(--ink-muted) transition hover:text-foreground"
            >
                {CTA_LABELS.signIn}
            </Link>
            <Link
                href={appendCallbackUrl("/auth/signup", callbackUrl)}
                className="rounded-full bg-(--accent) px-5 py-2 text-sm font-medium text-white transition hover:opacity-90"
            >
                {CTA_LABELS.getStarted}
            </Link>
        </>
    );
}

function InviteAwareHeaderAuthLinks() {
    return <HeaderAuthLinks callbackUrl={inviteCallbackOf(usePathname(), useSearchParams())} />;
}

/** The auth header's Sign In and Get started; they keep the invite as the callback. */
export function AuthHeaderLinks() {
    return (
        <Suspense fallback={<HeaderAuthLinks />}>
            <InviteAwareHeaderAuthLinks />
        </Suspense>
    );
}
