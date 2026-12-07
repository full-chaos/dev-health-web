import type { Metadata } from "next";
import Link from "next/link";

import { AcceptInviteForm } from "@/components/auth/AcceptInviteForm";
import { Notice } from "@/components/ui/Notice";
import { auth } from "@/lib/auth";
import { CTA_LABELS } from "@/lib/design/cta";
import { ACCEPT_INVITE_TEXT } from "@/lib/onboarding/acceptInviteText";
import { appendCallbackUrl } from "@/lib/post-login-redirect";

export const dynamic = "force-dynamic";

// The invite token is in the URL: no Referer header may carry it off this page.
export const metadata: Metadata = {
    referrer: "no-referrer",
};

type SearchParams = Promise<{ token?: string | string[] }>;

const linkClass =
    "block w-full rounded-md px-4 py-2 text-center text-sm font-medium transition-opacity hover:opacity-90";

/**
 * CHAOS-14917: the page the invite email links (`/accept-invite?token=...`). Public, so a signed-out
 * invitee sees a sign-in card whose links bring the invite back after sign-in or sign-up. The page
 * never calls the backend when it loads: the accept is one click, through a server action.
 */
export default async function AcceptInvitePage({ searchParams }: { searchParams: SearchParams }) {
    const params = await searchParams;
    const token = typeof params.token === "string" ? params.token : "";
    const session = token ? await auth() : null;
    const returnTo = `/accept-invite?${new URLSearchParams({ token }).toString()}`;

    let body: React.ReactNode;
    if (!token) {
        body = (
            <Notice variant="danger" live={false} centered>
                {ACCEPT_INVITE_TEXT.invalid}
            </Notice>
        );
    } else if (!session?.access_token || !session.user) {
        body = (
            <div className="space-y-4">
                <p className="text-center text-sm text-[var(--ink-muted)]">
                    {ACCEPT_INVITE_TEXT.signin}
                </p>
                <Link
                    href={appendCallbackUrl("/auth/signin", returnTo)}
                    className={`${linkClass} bg-[var(--accent)] text-white`}
                >
                    {CTA_LABELS.signIn}
                </Link>
                <Link
                    href={appendCallbackUrl("/auth/signup", returnTo)}
                    className={`${linkClass} border border-[var(--card-stroke)] text-[var(--foreground)]`}
                >
                    {CTA_LABELS.createAccount}
                </Link>
            </div>
        );
    } else {
        body = <AcceptInviteForm token={token} />;
    }

    return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--background)] px-4 py-12 sm:px-6 lg:px-8">
            <div className="w-full max-w-md space-y-8">
                <div className="text-center">
                    <h2 className="mt-6 text-3xl font-bold tracking-tight text-[var(--foreground)]">
                        Join an organization
                    </h2>
                </div>
                <div className="mt-8 rounded-lg border border-[var(--card-stroke)] bg-[var(--card)] px-4 py-8 shadow sm:px-10">
                    {body}
                </div>
            </div>
        </div>
    );
}
