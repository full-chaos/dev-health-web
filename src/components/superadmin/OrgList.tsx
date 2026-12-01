"use client";

import { listOrganizations } from "@/lib/admin/server";
import type { Organization } from "@/lib/admin/types";
import { LoadMoreButton, usePagedRows } from "./LoadMoreButton";
import { OrgTable } from "./OrgTable";

export function OrgList({ orgs }: { orgs: Organization[] }) {
    const { rows, more, loading, loadMore } = usePagedRows(orgs, listOrganizations);
    return (
        <>
            <OrgTable orgs={rows} />
            {more && <LoadMoreButton loading={loading} onClick={loadMore} />}
        </>
    );
}
