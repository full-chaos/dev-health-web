// CHAOS-11213: web sends the request id ACR keeps (req_ + 32 lowercase hex) and logs it, with no
// credential in the log. ACR replaces any other form (a UUID) with a minted id, which loses the join.
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/logger", () => ({
    logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { AcrRuntimeClient } from "../client";
import { loadAcrRuntimeConfig } from "../config";
import { approveDeviceAuthorization } from "../service";

const ACR_REQUEST_ID = /^req_[0-9a-f]{32}$/;
const USER = "5e5510aa-6a1e-4c4e-9d3b-2b7f0c1a9e01";
const ORG = "3f9a1c77-2e4b-4d10-b5c8-6a7e9d0b1c23";
const server = setupServer(
    http.get("http://ops.example.test/api/v1/admin/impersonate/status", () =>
        HttpResponse.json({
            expires_at: null,
            is_impersonating: false,
            target_email: null,
            target_org_id: null,
            target_user_id: null,
        }),
    ),
    http.get("http://ops.example.test/api/v1/licensing/entitlements/:orgId", () =>
        HttpResponse.json({
            features: { agent_context_runtime: true, ask_dev: true },
            is_valid: true,
        }),
    ),
);
const temporaryPaths: string[] = [];

function configure(): void {
    const keys = generateKeyPairSync("ed25519");
    const directory = mkdtempSync(join(tmpdir(), "acr-request-id-"));
    temporaryPaths.push(directory);
    const keyFile = join(directory, "web-assertion.key");
    writeFileSync(keyFile, keys.privateKey.export({ format: "pem", type: "pkcs8" }));
    chmodSync(keyFile, 0o600);
    vi.stubEnv("ACR_API_ORIGIN", "https://acr.example.test");
    vi.stubEnv("ACR_REQUEST_TIMEOUT_MS", "5000");
    vi.stubEnv("ACR_WEB_ASSERTION_AUDIENCE", "acr-api");
    vi.stubEnv("ACR_WEB_ASSERTION_ISSUER", "dev-health-web");
    vi.stubEnv("ACR_WEB_ASSERTION_KEY_FILE", keyFile);
    vi.stubEnv("ACR_WEB_ASSERTION_KID", "web-key-2026");
    vi.stubEnv("BACKEND_URL", "http://ops.example.test");
}

function opsAccessToken(): string {
    const encode = (value: object) =>
        Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
    return `${encode({ alg: "EdDSA", kid: "kid-1", typ: "at+jwt" })}.${encode({
        aud: "dev-health-api",
        sid: "ses_fQw-UpG0T3qKYw5bnC1PEA",
        sub: "prn_XlUQqmoeTE6dOyt_DBqeAQ",
    })}.c2lnbmF0dXJl`;
}

function captureRequestIds(): string[] {
    const seen: string[] = [];
    server.use(
        http.post("https://acr.example.test/api/v1/oauth/device_approval", ({ request }) => {
            seen.push(request.headers.get("X-Request-ID") ?? "");
            return HttpResponse.json(
                { schema_version: "device_approval_response.v1", status: "approved" },
                { headers: { "X-Request-ID": "req_00112233445566778899aabbccddeeff" } },
            );
        }),
    );
    return seen;
}

function expectNoCredentialOrIdentity(): void {
    const everything = JSON.stringify([
        vi.mocked(logger.debug).mock.calls,
        vi.mocked(logger.info).mock.calls,
        vi.mocked(logger.warn).mock.calls,
        vi.mocked(logger.error).mock.calls,
    ]);
    expect(everything).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(everything).not.toMatch(/bearer\s+\S{8,}/i);
    for (const value of [ORG, USER, "ses_"]) expect(everything).not.toContain(value);
}

const approve = () =>
    approveDeviceAuthorization({
        repositoryScopes: ["*"],
        scopeFingerprint: "organization",
        signal: new AbortController().signal,
        userCode: "ABCD2345",
    });

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());
beforeEach(() => {
    configure();
    vi.mocked(auth).mockResolvedValue({
        access_token: opsAccessToken(),
        expires: "2026-07-16T00:00:00.000Z",
        user: { id: USER, org_id: ORG, real_org_id: ORG },
    });
});
afterEach(() => {
    server.resetHandlers();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    for (const temporaryPath of temporaryPaths.splice(0)) {
        rmSync(temporaryPath, { force: true, recursive: true });
    }
});

describe("the request id on ACR calls", () => {
    it("sends req_ + 32 lowercase hex, a new one per call (ACR drops any other form)", async () => {
        const seen = captureRequestIds();
        await approve();
        await approve();
        expect(seen).toHaveLength(2);
        for (const id of seen) expect(id).toMatch(ACR_REQUEST_ID);
        expect(seen[0]).not.toBe(seen[1]);
    });

    it("logs the id it sent and ACR's echo, and no credential", async () => {
        const seen = captureRequestIds();
        await approve();
        const calls = vi.mocked(logger.info).mock.calls;
        const line = calls
            .map(([fields]) => fields as unknown as Record<string, unknown>)
            .find((fields) => fields?.["request_id"] === seen[0]);
        expect(line).toBeDefined();
        expect(line).toMatchObject({
            acr_request_id: "req_00112233445566778899aabbccddeeff",
            status: 200,
        });
        expect(Object.keys(line as object).sort()).toEqual([
            "acr_request_id",
            "module",
            "path",
            "request_id",
            "status",
        ]);
        expectNoCredentialOrIdentity();
    });

    it("first-party authorize sends the same form and logs it joined to ACR's echo", async () => {
        const seen: string[] = [];
        server.use(
            http.post("https://acr.example.test/authorize/first-party", ({ request }) => {
                seen.push(request.headers.get("X-Request-ID") ?? "");
                return new HttpResponse(null, {
                    headers: {
                        location: "https://www.example.test/acr/authorize?handle=h",
                        "X-Request-ID": "req_00112233445566778899aabbccddeeff",
                    },
                    status: 302,
                });
            }),
        );
        await new AcrRuntimeClient(loadAcrRuntimeConfig()).oauthAuthorizeFirstParty({
            authorization: { orgId: ORG, repositoryScopes: ["*"], subject: USER } as never,
            params: { response_type: "code" },
            signal: new AbortController().signal,
        });
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatch(ACR_REQUEST_ID);
        const line = vi
            .mocked(logger.info)
            .mock.calls.map(([fields]) => fields as unknown as Record<string, unknown>)
            .find((fields) => fields?.["request_id"] === seen[0]);
        expect(line).toMatchObject({
            acr_request_id: "req_00112233445566778899aabbccddeeff",
            path: "/authorize/first-party",
            status: 302,
        });
        expect(Object.keys(line as object).sort()).toEqual([
            "acr_request_id",
            "module",
            "path",
            "request_id",
            "status",
        ]);
        expectNoCredentialOrIdentity();
    });
});
