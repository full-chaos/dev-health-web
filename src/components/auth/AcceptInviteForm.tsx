"use client";

import { useState } from "react";

import { Notice } from "@/components/ui/Notice";
import { acceptInvite, type AcceptInviteReason } from "@/lib/onboarding/acceptInvite";
import { ACCEPT_INVITE_TEXT } from "@/lib/onboarding/acceptInviteText";
import { applyOrgSessionHandoff } from "@/lib/sessionHandoffApply";
import { useReadySessionUpdate } from "@/lib/useReadySessionUpdate";

type Problem = AcceptInviteReason | "notApplied";

/** CHAOS-14917: one click accepts the invite; the new org's session goes in, then the org home opens. */
export function AcceptInviteForm({ token }: { token: string }) {
    const { update, sessionReady } = useReadySessionUpdate();
    const [loading, setLoading] = useState(false);
    const [problem, setProblem] = useState<Problem | null>(null);

    const accept = async () => {
        setLoading(true);
        setProblem(null);
        try {
            const result = await acceptInvite(token);
            if (!result.ok) {
                setProblem(result.reason);
                return;
            }
            const applied = await applyOrgSessionHandoff(
                update,
                result.sessionHandoff,
                result.orgId,
                sessionReady,
            );
            if (!applied) {
                setProblem("notApplied");
                return;
            }
            // Hard navigation, so the proxy reads the new session cookie; replace() drops the
            // invite URL from the history.
            window.location.replace("/dashboard");
        } catch {
            setProblem("failed");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="space-y-4">
            {problem && (
                <Notice variant="danger" centered>
                    {ACCEPT_INVITE_TEXT[problem]}
                </Notice>
            )}
            <button
                type="button"
                onClick={accept}
                disabled={loading}
                className="w-full rounded-md bg-[var(--accent)] px-4 py-2 font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
                {loading ? "Accepting invite..." : "Accept invite"}
            </button>
        </div>
    );
}
