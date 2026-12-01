"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ADMIN_LIST_PAGE_SIZE } from "@/lib/admin/api/listPage";
import { CTA_LABELS } from "@/lib/design/cta";
import type { ActionResult } from "@/lib/result";

export function usePagedRows<T>(
    initial: T[],
    fetchPage: (offset: number) => Promise<ActionResult<T[]>>,
) {
    const [rows, setRows] = useState(initial);
    const [more, setMore] = useState(initial.length >= ADMIN_LIST_PAGE_SIZE);
    const [loading, setLoading] = useState(false);

    const loadMore = async () => {
        setLoading(true);
        try {
            const res = await fetchPage(rows.length);
            if (res.error || !res.data) {
                toast.error(res.error ?? "Could not load more rows.");
                return;
            }
            const next = res.data;
            setRows((prev) => {
                const seen = new Set(prev.map((r) => (r as { id: string }).id));
                return [...prev, ...next.filter((r) => !seen.has((r as { id: string }).id))];
            });
            setMore(next.length >= ADMIN_LIST_PAGE_SIZE);
        } finally {
            setLoading(false);
        }
    };

    return { rows, more, loading, loadMore };
}

export function LoadMoreButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
    return (
        <div className="flex justify-center pt-4">
            <button
                type="button"
                onClick={onClick}
                disabled={loading}
                className="inline-flex items-center rounded-xl border border-(--card-stroke) px-4 py-2 text-sm font-medium text-foreground hover:bg-(--card-70) disabled:opacity-50"
            >
                {CTA_LABELS.loadMore}
            </button>
        </div>
    );
}
