"use server";

import { adminApi } from "../api";
import { ADMIN_LIST_PAGE_SIZE } from "../api/listPage";
import type { ActionResult } from "@/lib/result";
import type { User, UserCreate, UserUpdate } from "../types";
import { getSessionContext, requireSuperuserToken, withErrorHandling } from "./_shared";

export async function listUsers(query?: string): Promise<ActionResult<User[]>> {
    return withErrorHandling(async () => {
        const { token, orgId } = await getSessionContext();
        return adminApi.users.list(token, orgId, query, true);
    });
}

export async function listPlatformUsers(
    query?: string,
    offset?: number,
): Promise<ActionResult<User[]>> {
    return withErrorHandling(async () => {
        const token = await requireSuperuserToken({
            action: "admin.users",
            guard: "platform.users",
        });
        return adminApi.users.list(
            token,
            undefined,
            query,
            false,
            offset === undefined ? undefined : { limit: ADMIN_LIST_PAGE_SIZE, offset },
        );
    });
}

export async function getUser(userId: string): Promise<ActionResult<User>> {
    return withErrorHandling(async () => {
        const { token, orgId } = await getSessionContext();
        return adminApi.users.get(userId, token, orgId);
    });
}

export async function updateUser(userId: string, data: UserUpdate): Promise<ActionResult<User>> {
    return withErrorHandling(async () => {
        const { token, orgId } = await getSessionContext({ write: "members.update" });
        return adminApi.users.update(userId, data, token, orgId);
    });
}

export async function deleteUser(userId: string): Promise<ActionResult<void>> {
    return withErrorHandling(async () => {
        const { token, orgId } = await getSessionContext({ write: "members.manage" });
        return adminApi.users.delete(userId, token, orgId);
    });
}

export async function setUserPassword(
    userId: string,
    password: string,
    adminPassword: string,
): Promise<ActionResult<void>> {
    return withErrorHandling(async () => {
        const token = await requireSuperuserToken({
            action: "admin.users",
            guard: "platform.users",
        });
        const { orgId } = await getSessionContext();
        return adminApi.users.setPassword(userId, password, adminPassword, token, orgId);
    });
}

export async function getPlatformUser(userId: string): Promise<ActionResult<User>> {
    return withErrorHandling(async () => {
        const token = await requireSuperuserToken({
            action: "admin.users",
            guard: "platform.users",
        });
        const { orgId } = await getSessionContext();
        return adminApi.users.get(userId, token, orgId);
    });
}

export async function updatePlatformUser(
    userId: string,
    data: UserUpdate,
): Promise<ActionResult<User>> {
    return withErrorHandling(async () => {
        const token = await requireSuperuserToken({
            action: "admin.users",
            guard: "platform.users",
        });
        const { orgId } = await getSessionContext();
        return adminApi.users.update(userId, data, token, orgId);
    });
}

export async function deletePlatformUser(userId: string): Promise<ActionResult<void>> {
    return withErrorHandling(async () => {
        const token = await requireSuperuserToken({
            action: "admin.users",
            guard: "platform.users",
        });
        const { orgId } = await getSessionContext();
        return adminApi.users.delete(userId, token, orgId);
    });
}

/**
 * Platform-level create: no X-Org-Id, so the backend creates a platform user
 * with no org membership (an org-scoped superuser create would join the
 * superuser's own org).
 */
export async function createPlatformUser(data: UserCreate): Promise<ActionResult<User>> {
    return withErrorHandling(async () => {
        const token = await requireSuperuserToken({
            action: "admin.users",
            guard: "platform.users",
        });
        return adminApi.users.create(data, token, undefined);
    });
}
