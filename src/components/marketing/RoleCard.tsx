import { useId, type ReactNode } from "react";
import Link from "next/link";
import { CTA_LABELS } from "@/lib/design/cta";

export type RoleCardProps = {
    label?: string;
    title: string;
    description: string;
    example: string;
    destination: string;
    href: string;
    icon: ReactNode;
};

export function RoleCard({
    label,
    title,
    description,
    example,
    destination,
    href,
    icon,
}: RoleCardProps) {
    const requirementId = useId();
    return (
        <article className="flex min-w-0 flex-col self-start rounded-3xl border border-(--card-stroke) bg-(--card-80) p-6">
            <div className="flex items-center gap-3">
                <div
                    aria-hidden="true"
                    className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent-text)"
                >
                    {icon}
                </div>
                <p className="text-label-caps uppercase tracking-[0.2em] text-(--ink-muted)">
                    {label ?? destination}
                </p>
            </div>
            <h3 className="mt-4 font-(--font-display) text-lg">{title}</h3>
            <p className="mt-2 mb-4 text-sm leading-relaxed text-(--ink-muted)">{description}</p>
            <details>
                <summary className="cursor-pointer rounded py-3 text-sm font-medium text-(--accent-text) hover:underline focus-visible:outline-2 focus-visible:outline-offset-2">
                    {CTA_LABELS.seeRoleExample}
                    <span className="sr-only"> — {title}</span>
                </summary>
                <p className="mb-3 rounded-xl bg-(--accent)/10 p-4 text-sm leading-relaxed">
                    <span className="mb-1 block text-xs font-medium text-(--accent-text)">
                        Synthetic data
                    </span>
                    {example}
                </p>
            </details>
            <Link
                href={href}
                aria-describedby={requirementId}
                prefetch={false}
                className="self-start rounded py-2 text-sm text-(--ink-muted) underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2"
            >
                {CTA_LABELS.open} {destination}
            </Link>
            <span id={requirementId} className="text-xs text-(--ink-muted)">
                Account required
            </span>
        </article>
    );
}
