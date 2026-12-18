"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { CTA_LABELS } from "@/lib/design/cta";

const links = [
    { href: "/marketing", label: CTA_LABELS.solutions },
    { href: "/marketing/pricing", label: CTA_LABELS.pricing },
    { href: "/auth/signin", label: CTA_LABELS.signIn },
];

export function MarketingNavigation() {
    const [open, setOpen] = useState(false);
    const menuId = useId();
    const navigation = useRef<HTMLDivElement>(null);
    const toggle = useRef<HTMLButtonElement>(null);
    const Icon = open ? X : Menu;

    useEffect(() => {
        if (!open) return;
        function closeOutside(event: MouseEvent) {
            if (event.target instanceof Node && !navigation.current?.contains(event.target)) {
                setOpen(false);
            }
        }
        document.addEventListener("click", closeOutside, true);
        return () => document.removeEventListener("click", closeOutside, true);
    }, [open]);

    return (
        <div
            ref={navigation}
            className="contents"
            onKeyDown={(event) => {
                if (open && event.key === "Escape") {
                    setOpen(false);
                    toggle.current?.focus();
                }
            }}
        >
            <button
                type="button"
                ref={toggle}
                aria-label={CTA_LABELS.marketingMenu}
                aria-expanded={open}
                aria-controls={menuId}
                className="grid size-11 place-items-center rounded-full border border-(--card-stroke) md:hidden"
                onClick={() => setOpen(!open)}
            >
                <Icon aria-hidden="true" size={20} />
            </button>
            <div
                id={menuId}
                className={`${open ? "flex" : "hidden"} w-full flex-col md:flex md:w-auto md:flex-row md:items-center md:gap-4`}
            >
                {links.map(({ href, label }) => (
                    <Link
                        key={href}
                        href={href}
                        className="flex min-h-11 items-center text-sm text-(--ink-muted) transition hover:text-foreground md:min-h-0"
                        onClick={() => setOpen(false)}
                    >
                        {label}
                    </Link>
                ))}
            </div>
        </div>
    );
}
