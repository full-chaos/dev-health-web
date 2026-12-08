"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { rotateCustomerPushToken, revokeCustomerPushToken } from "@/lib/admin/server";
import { TokenRevealPanel } from "./TokenRevealPanel";
import { useTokenReveal } from "./TokenRevealProvider";
import { CredentialKindBadge } from "../CredentialKindBadge";
import { CTA_LABELS } from "@/lib/design/cta";
import {
    deriveTokenStatus,
    TOKEN_STATUS_LABELS,
    type CustomerPushTokenStatus,
} from "@/lib/customer-push/token-status";
import type { CustomerPushToken } from "@/lib/admin/types";

type CustomerPushTokenListProps = {
    tokens: CustomerPushToken[];
    newTokenHref: string;
    examplesHref: string;
};

const STATUS_STYLES: Record<CustomerPushTokenStatus, string> = {
    active: "bg-(--positive)/12 text-(--positive) border-(--positive)/30",
    revoked: "bg-(--negative)/12 text-(--negative) border-(--negative)/30",
    expired: "bg-(--card-stroke) text-(--ink-muted) border-(--card-stroke)",
    never_used: "bg-(--info)/12 text-(--info) border-(--info)/30",
};

function TokenStatusBadge({ status }: { status: CustomerPushTokenStatus }) {
    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}
        >
            {TOKEN_STATUS_LABELS[status]}
        </span>
    );
}

function formatTimestamp(value: string | null) {
    if (!value) return "—";
    return new Date(value).toLocaleString();
}

function TokenRow({ token, examplesHref }: { token: CustomerPushToken; examplesHref: string }) {
    const [isRotating, startRotating] = useTransition();
    const [isRevoking, startRevoking] = useTransition();
    const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);
    // CHAOS-15098: the reveal lives in the source layout's provider, so a remount of this row keeps it.
    const { visit, revealFor, show, dismiss } = useTokenReveal();
    const rotated = revealFor(token.id);
    const [revoked, setRevoked] = useState(false);

    const status = revoked ? "revoked" : deriveTokenStatus(token);
    const isBusy = isRotating || isRevoking;

    const handleRotate = () => {
        // The visit this rotate starts in: its answer shows a reveal only while this visit lasts.
        const startedIn = visit;
        startRotating(async () => {
            const result = await rotateCustomerPushToken(token.id);
            if (result.error) {
                toast.error(result.error);
            } else if (result.data) {
                show(token.id, result.data, startedIn);
                toast.success("Token rotated");
            }
        });
    };

    const handleRevoke = () => {
        startRevoking(async () => {
            const result = await revokeCustomerPushToken(token.id);
            if (result.error) {
                toast.error(result.error);
            } else {
                setRevoked(true);
                setShowRevokeConfirm(false);
                toast.success("Token revoked");
            }
        });
    };

    if (rotated) {
        return (
            <TokenRevealPanel
                token={rotated.token}
                name={rotated.name}
                scopes={rotated.scopes}
                examplesHref={examplesHref}
                onDismiss={() => dismiss(token.id)}
            />
        );
    }

    return (
        <div
            data-testid={`token-row-${token.id}`}
            className="flex flex-col gap-3 rounded-lg border border-(--border) bg-(--surface) p-4 sm:flex-row sm:items-center sm:justify-between"
        >
            <div>
                <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-(--text-primary)">{token.name}</h3>
                    <CredentialKindBadge kind="external_push" />
                    <TokenStatusBadge status={status} />
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                    {token.scopes.map((scope) => (
                        <span
                            key={scope}
                            className="rounded-full bg-(--card-70) px-2 py-0.5 text-xs font-mono text-(--ink-muted)"
                        >
                            {scope}
                        </span>
                    ))}
                </div>
                <p className="mt-1.5 text-xs text-(--ink-muted)">
                    Last used: {formatTimestamp(token.last_used_at)} · Created:{" "}
                    {formatTimestamp(token.created_at)}
                </p>
            </div>
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={handleRotate}
                    disabled={isBusy || status === "revoked"}
                    className="inline-flex items-center justify-center rounded-md border border-(--border) bg-(--surface) px-3 py-1.5 text-sm font-medium text-(--text-primary) hover:bg-(--surface-raised) disabled:opacity-50"
                >
                    {isRotating ? "Rotating..." : CTA_LABELS.rotate}
                </button>
                <button
                    type="button"
                    onClick={() => setShowRevokeConfirm(true)}
                    disabled={isBusy || status === "revoked"}
                    className="inline-flex items-center justify-center rounded-md border border-(--negative)/30 bg-(--negative)/12 px-3 py-1.5 text-sm font-medium text-(--negative) hover:bg-(--negative)/12 disabled:opacity-50"
                >
                    {CTA_LABELS.revoke}
                </button>
            </div>

            {showRevokeConfirm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
                    <div className="w-full max-w-md rounded-xl border border-(--card-stroke) bg-(--card) p-6 shadow-2xl">
                        <h3 className="mb-4 text-lg font-semibold text-(--foreground)">
                            Revoke credential
                        </h3>
                        <p className="mb-6 text-sm text-(--ink-muted)">
                            Are you sure you want to revoke <strong>{token.name}</strong>? Any
                            runner using this token will immediately lose access.
                        </p>
                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setShowRevokeConfirm(false)}
                                disabled={isRevoking}
                                className="rounded-md border border-(--card-stroke) px-4 py-2 text-sm hover:bg-(--card-80) disabled:opacity-50"
                            >
                                {CTA_LABELS.cancel}
                            </button>
                            <button
                                type="button"
                                onClick={handleRevoke}
                                disabled={isRevoking}
                                className="rounded-md bg-(--negative) px-4 py-2 text-sm font-medium text-(--accent-foreground) hover:bg-(--negative)/90 disabled:opacity-50"
                            >
                                {isRevoking ? "Revoking..." : CTA_LABELS.revoke}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export function CustomerPushTokenList({
    tokens,
    newTokenHref,
    examplesHref,
}: CustomerPushTokenListProps) {
    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between">
                <h2 className="text-lg font-medium text-(--text-primary)">Credentials</h2>
                <Link
                    href={newTokenHref}
                    className="inline-flex items-center justify-center rounded-md bg-(--action) px-4 py-2 text-sm font-medium text-(--on-action) hover:bg-(--action)/90"
                >
                    {CTA_LABELS.createCredential}
                </Link>
            </div>

            {tokens.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-(--border) bg-(--surface) py-12 text-center">
                    <h3 className="mb-2 text-lg font-medium text-(--text-primary)">
                        No credentials yet for this source
                    </h3>
                    <p className="mb-6 text-sm text-(--ink-muted)">
                        Create an ingest credential so your CI/CD job or relay can push data.
                    </p>
                    <Link
                        href={newTokenHref}
                        className="inline-flex items-center justify-center rounded-md bg-(--action) px-4 py-2 text-sm font-medium text-(--on-action) hover:bg-(--action)/90"
                    >
                        {CTA_LABELS.createCredential}
                    </Link>
                </div>
            ) : (
                <div className="space-y-3">
                    {tokens.map((token) => (
                        <TokenRow key={token.id} token={token} examplesHref={examplesHref} />
                    ))}
                </div>
            )}
        </div>
    );
}
