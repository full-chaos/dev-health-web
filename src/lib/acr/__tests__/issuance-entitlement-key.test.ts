// CHAOS-14925 (CHAOS-14922 step 2): the credential-issuance gate takes its feature key from the surface.
// Hosted MCP issuance (device approval, OAuth consent, /api/agent-context/*) needs agent_context_runtime;
// the Ask Dev browser authorize needs ask_dev. Neither key grants the other. Synthetic fixtures only.
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
    checkRateLimit: vi.fn(async () => ({ limited: false, retryAfter: 0 })),
}));
vi.mock("@/lib/client-ip", () => ({ getClientIpFromEnv: () => "127.0.0.1" }));

import { auth } from "@/lib/auth";
import { acrRuntimeErrorCodes } from "../errors";
import {
    approveDeviceAuthorization,
    authorizeAskDevBrowser,
    createContextPacket,
    decideOAuthConsent,
    openOAuthConsent,
    getExpandedEvidence,
    listAuthorizedRepositories,
    previewDeviceAuthorization,
    previewOAuthConsent,
} from "../service";

const ORG = "org-123";
const WEB_ORIGIN = "https://app.example.test";
const ACR = "https://acr.example.test";
const ACR_ISSUER = "https://acr-public.example.test";
const OPS = "http://ops.example.test";
const HANDLE = "H".repeat(43);
const REPOSITORY = "acme/alpha";
const MCP_REDIRECT = "http://localhost:53141/cb?code=c0de&state=s7a7e";
const BROWSER_REDIRECT = `${WEB_ORIGIN}/ask-dev/oauth/callback?code=c0de&state=s7a7e&iss=${encodeURIComponent(ACR_ISSUER)}`;

const MCP_PREVIEW = {
    client_kind: "metadata_document",
    client_name: "Claude Code",
    client_self_asserted: false,
    expires_at: "2026-11-08T23:00:00Z",
    redirect_origin: "http://localhost:53141",
    resource: "https://mcp.example.test/mcp",
    scopes: ["context:read", "evidence:read"],
};
const BROWSER_PREVIEW = {
    ...MCP_PREVIEW,
    client_name: "Dev Health",
    redirect_origin: WEB_ORIGIN,
    resource: ACR_ISSUER,
};

const AGENT_CONTEXT_RUNTIME_ONLY = { agent_context_runtime: true, ask_dev: false };
const ASK_DEV_ONLY = { agent_context_runtime: false, ask_dev: true };
const NEITHER = { agent_context_runtime: false, ask_dev: false };

const SID = "ses_AAAAAAAAAAAAAAAAAAAAAQ";
const encodeSegment = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const TOKEN = `${encodeSegment({ alg: "HS256", typ: "JWT" })}.${encodeSegment({ sub: "user-123", tv: 1, sid: SID })}.c2lnbmF0dXJl`;

const server = setupServer();
const temporaryPaths: string[] = [];
let features: Record<string, boolean> = NEITHER;
let acrCalls = 0;
let consentPreview: Record<string, unknown> = MCP_PREVIEW;
const signal = () => new AbortController().signal;

function installPeers(): void {
    server.use(
        http.get(`${OPS}/api/v1/admin/impersonate/status`, () =>
            HttpResponse.json({ is_impersonating: false }),
        ),
        http.get(`${OPS}/api/v1/licensing/entitlements/:orgId`, () =>
            HttpResponse.json({ features, is_valid: true }),
        ),
        http.post(`${OPS}/graphql`, () =>
            HttpResponse.json({ data: { catalog: { values: [{ count: 1, value: REPOSITORY }] } } }),
        ),
        http.post(`${ACR}/api/v1/oauth/device_approval`, async ({ request }) => {
            acrCalls += 1;
            const body = (await request.json()) as Record<string, unknown>;
            return body["schema_version"] === "device_approval_request.v1"
                ? HttpResponse.json({
                      schema_version: "device_approval_response.v1",
                      status: "approved",
                  })
                : HttpResponse.json({ schema_version: "device_approval_preview_response.v1" });
        }),
        http.post(`${ACR}/authorize/consent`, async ({ request }) => {
            acrCalls += 1;
            const body = (await request.json()) as Record<string, unknown>;
            if (body["action"] === "preview") return HttpResponse.json(consentPreview);
            return HttpResponse.json({
                redirect_url: consentPreview === BROWSER_PREVIEW ? BROWSER_REDIRECT : MCP_REDIRECT,
            });
        }),
        http.post(`${ACR}/authorize/first-party`, () => {
            acrCalls += 1;
            return new HttpResponse(null, {
                status: 302,
                headers: { location: `${WEB_ORIGIN}/acr/authorize?handle=${HANDLE}` },
            });
        }),
        http.all(`${ACR}/api/v1/agent-context/*`, () => {
            acrCalls += 1;
            return HttpResponse.json({ error: "unavailable" }, { status: 503 });
        }),
    );
}

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());
beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), "acr-entitlement-key-"));
    temporaryPaths.push(dir);
    const keyFile = join(dir, "web-assertion.key");
    writeFileSync(
        keyFile,
        generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }),
    );
    chmodSync(keyFile, 0o600);
    vi.stubEnv("ACR_API_ORIGIN", ACR);
    vi.stubEnv("ACR_OAUTH_ISSUER", ACR_ISSUER);
    vi.stubEnv("ACR_REQUEST_TIMEOUT_MS", "5000");
    vi.stubEnv("ACR_WEB_ASSERTION_AUDIENCE", "dev-health-acr");
    vi.stubEnv("ACR_WEB_ASSERTION_ISSUER", "dev-health-web");
    vi.stubEnv("ACR_WEB_ASSERTION_KEY_FILE", keyFile);
    vi.stubEnv("ACR_WEB_ASSERTION_KID", "web-key-2026");
    vi.stubEnv("AUTH_URL", WEB_ORIGIN);
    vi.stubEnv("BACKEND_URL", OPS);
    vi.mocked(auth).mockResolvedValue({
        access_token: TOKEN,
        expires: "2026-11-16T00:00:00.000Z",
        user: { id: "user-123", org_id: ORG, real_org_id: ORG, role: "member" },
    } as never);
    features = NEITHER;
    acrCalls = 0;
    consentPreview = MCP_PREVIEW;
    installPeers();
});
afterEach(() => {
    server.resetHandlers();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    for (const dir of temporaryPaths.splice(0)) rmSync(dir, { force: true, recursive: true });
});

const NOT_ENTITLED = { code: acrRuntimeErrorCodes.notEntitled, status: 403 };

const mcpIssuance: readonly (readonly [string, () => Promise<unknown>])[] = [
    [
        "device preview",
        () => previewDeviceAuthorization({ signal: signal(), userCode: "ABCD2345" }),
    ],
    [
        "device approve",
        () =>
            approveDeviceAuthorization({
                repositoryScopes: ["*"],
                scopeFingerprint: "organization",
                signal: signal(),
                userCode: "ABCD2345",
            }),
    ],
    ["consent preview", () => previewOAuthConsent({ handle: HANDLE, signal: signal() })],
    [
        "consent approve",
        () =>
            decideOAuthConsent({
                action: "approve",
                handle: HANDLE,
                repositoryScopes: ["*"],
                scopeFingerprint: "organization",
                signal: signal(),
            }),
    ],
    [
        "consent deny",
        () => decideOAuthConsent({ action: "deny", handle: HANDLE, signal: signal() }),
    ],
];

describe("MCP credential issuance is gated on agent_context_runtime", () => {
    it.each(mcpIssuance)("Given agent_context_runtime only, %s is issued", async (_name, run) => {
        features = AGENT_CONTEXT_RUNTIME_ONLY;
        await expect(run()).resolves.toBeTruthy();
        expect(acrCalls).toBeGreaterThan(0);
    });

    it.each(mcpIssuance)("Given ask_dev only, %s is not_entitled", async (_name, run) => {
        features = ASK_DEV_ONLY;
        await expect(run()).rejects.toMatchObject(NOT_ENTITLED);
        expect(acrCalls).toBe(0);
    });

    it.each(mcpIssuance)("Given neither key, %s is not_entitled", async (_name, run) => {
        features = NEITHER;
        await expect(run()).rejects.toMatchObject(NOT_ENTITLED);
        expect(acrCalls).toBe(0);
    });
});

describe("/api/agent-context/* is gated on agent_context_runtime", () => {
    it("Given agent_context_runtime only, the repository list is served", async () => {
        features = AGENT_CONTEXT_RUNTIME_ONLY;
        await expect(listAuthorizedRepositories(ORG)).resolves.toEqual([REPOSITORY]);
    });

    it("Given agent_context_runtime only, the context packet passes the entitlement gate", async () => {
        features = AGENT_CONTEXT_RUNTIME_ONLY;
        const error: unknown = await createContextPacket({
            body: { goal: "verify", repository: REPOSITORY },
            signal: signal(),
        }).then(
            () => null,
            (caught: unknown) => caught,
        );
        expect(error).not.toMatchObject(NOT_ENTITLED);
    });

    const refusals: readonly (readonly [string, () => Promise<unknown>])[] = [
        ["repository list", () => listAuthorizedRepositories(ORG)],
        [
            "context packet",
            () =>
                createContextPacket({
                    body: { goal: "verify", repository: REPOSITORY },
                    signal: signal(),
                }),
        ],
        [
            "expanded evidence",
            () =>
                getExpandedEvidence({
                    evidenceRefId: "ev_" + "A".repeat(26),
                    repository: REPOSITORY,
                    signal: signal(),
                }),
        ],
    ];

    it.each(refusals)("Given ask_dev only, the %s is not_entitled", async (_name, run) => {
        features = ASK_DEV_ONLY;
        await expect(run()).rejects.toMatchObject(NOT_ENTITLED);
        expect(acrCalls).toBe(0);
    });
});

describe("Ask Dev browser authorize is gated on ask_dev", () => {
    const authorize = () =>
        authorizeAskDevBrowser({ codeChallenge: "c".repeat(43), signal: signal(), state: "s7a7e" });

    it("Given ask_dev only, the authorize is authorized", async () => {
        features = ASK_DEV_ONLY;
        consentPreview = BROWSER_PREVIEW;
        await expect(authorize()).resolves.toEqual({
            kind: "authorized",
            code: "c0de",
            state: "s7a7e",
            iss: ACR_ISSUER,
        });
    });

    it("Given agent_context_runtime only, the authorize is not_entitled and ACR is not called", async () => {
        features = AGENT_CONTEXT_RUNTIME_ONLY;
        consentPreview = BROWSER_PREVIEW;
        await expect(authorize()).resolves.toMatchObject({
            kind: "refused",
            reason: "not_entitled",
        });
        expect(acrCalls).toBe(0);
    });
});

describe("Consent page with the first-party browser client", () => {
    const openPage = () => openOAuthConsent({ handle: HANDLE, signal: signal() });

    it("Given ask_dev only, the consent page refuses the first-party client (not_entitled)", async () => {
        features = ASK_DEV_ONLY;
        consentPreview = BROWSER_PREVIEW;
        await expect(openPage()).rejects.toMatchObject(NOT_ENTITLED);
        expect(acrCalls).toBe(0);
    });

    it("Given agent_context_runtime only, the consent page refuses the first-party client (the approve step needs ask_dev)", async () => {
        features = AGENT_CONTEXT_RUNTIME_ONLY;
        consentPreview = BROWSER_PREVIEW;
        await expect(openPage()).rejects.toMatchObject(NOT_ENTITLED);
    });

    it("Given both keys, the consent page approves the first-party client", async () => {
        features = { agent_context_runtime: true, ask_dev: true };
        consentPreview = BROWSER_PREVIEW;
        await expect(openPage()).resolves.toEqual({
            kind: "approved",
            redirectUrl: BROWSER_REDIRECT,
        });
    });
});
