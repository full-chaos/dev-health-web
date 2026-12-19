"use client";

import Link from "next/link";
import { useEffect, useRef, type ComponentProps } from "react";
import { countPublicStep } from "@/lib/telemetry/public-counters";

type Action = "sample" | "community" | "team" | "enterprise" | "guide";

export function PublicAction({
    action,
    native,
    ...props
}: Omit<ComponentProps<typeof Link>, "href" | "ref" | "onClick"> & {
    href: string;
    action?: Action;
    native?: boolean;
}) {
    const ref = useRef<HTMLAnchorElement>(null);
    useEffect(() => {
        if (
            !action ||
            action === "guide" ||
            !ref.current ||
            typeof IntersectionObserver === "undefined"
        )
            return;
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                countPublicStep(`${action}_shown`);
            }
        });
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, [action]);

    function activate() {
        if (!action) return;
        if (action !== "guide") {
            // Keyboard activation can precede the visibility callback.
            countPublicStep(`${action}_shown`);
            countPublicStep(action === "sample" ? "sample_activated" : `${action}_selected`);
        }
        if (action === "community" || action === "guide") countPublicStep("guide_outbound");
    }

    return native ? (
        <a {...props} ref={ref} onClick={activate} />
    ) : (
        <Link {...props} ref={ref} onClick={activate} />
    );
}
