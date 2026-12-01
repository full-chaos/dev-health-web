"use client";

import { listPlatformUsers } from "@/lib/admin/server";
import type { User } from "@/lib/admin/types";
import { LoadMoreButton, usePagedRows } from "./LoadMoreButton";
import { UserTable } from "./UserTable";

export function UserList({ users, query }: { users: User[]; query?: string }) {
    const { rows, more, loading, loadMore } = usePagedRows(users, (offset) =>
        listPlatformUsers(query, offset),
    );
    return (
        <>
            <UserTable users={rows} />
            {more && <LoadMoreButton loading={loading} onClick={loadMore} />}
        </>
    );
}
