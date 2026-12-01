import { READ_FAILED_MESSAGE } from "@/lib/readFailure";
import Link from "next/link";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { UserList } from "@/components/superadmin/UserList";
import { listPlatformUsers } from "@/lib/admin/server";
import { CTA_LABELS } from "@/lib/design/cta";
import { Notice } from "@/components/ui/Notice";
import { requireSuperuser } from "@/lib/auth";

type UsersPageProps = {
    searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default async function UsersPage({ searchParams }: UsersPageProps) {
    await requireSuperuser("/superadmin/users", "page:/superadmin/users");
    const params = (await searchParams) ?? {};
    const queryParam = Array.isArray(params.q) ? params.q[0] : params.q;
    const query = typeof queryParam === "string" ? queryParam.trim() : "";
    const { data: users, error } = await listPlatformUsers(query || undefined);

    if (error) {
        return (
            <div>
                <AdminHeader title="Users" description="Manage all users across the platform." />
                <Notice variant="danger" live={false}>
                    Error loading users. {READ_FAILED_MESSAGE}
                </Notice>
            </div>
        );
    }

    return (
        <div>
            <AdminHeader title="Users" description="Manage all users across the platform.">
                <div className="flex flex-wrap items-center gap-3">
                    <form
                        action="/superadmin/users"
                        method="get"
                        className="flex items-center gap-2"
                    >
                        <input
                            name="q"
                            type="search"
                            defaultValue={query}
                            placeholder="Search users..."
                            className="w-64 rounded-xl border border-(--card-stroke) bg-(--card-70) px-3 py-2 text-sm text-foreground focus:border-(--accent-2) focus:outline-none focus:ring-1 focus:ring-(--accent-2)"
                        />
                        <button
                            type="submit"
                            className="inline-flex items-center rounded-xl border border-(--card-stroke) px-3 py-2 text-sm font-medium text-foreground hover:bg-(--card-70)"
                        >
                            {CTA_LABELS.search}
                        </button>
                    </form>
                    <Link
                        href="/superadmin/service-accounts/new"
                        className="inline-flex items-center rounded-xl border border-(--card-stroke) px-4 py-2 text-sm font-medium text-foreground hover:bg-(--card-70)"
                    >
                        {CTA_LABELS.createServiceAccount}
                    </Link>
                    <Link
                        href="/superadmin/users/new"
                        className="inline-flex items-center rounded-xl bg-(--accent) px-4 py-2 text-sm font-medium text-white hover:bg-(--accent)/90"
                    >
                        {CTA_LABELS.createUser}
                    </Link>
                </div>
            </AdminHeader>
            <UserList key={query} users={users || []} query={query || undefined} />
        </div>
    );
}
