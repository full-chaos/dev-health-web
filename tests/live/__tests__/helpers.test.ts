import type { APIRequestContext, Page } from "@playwright/test";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
    dropAutoOrg,
    getSuperuserToken,
    loginUser,
    onboardOrg,
    provisionUser,
    registerUser,
    setupUser,
    signInCanonicalUser,
    userIdByEmail,
} from "../helpers";

const { execFileSync } = vi.hoisted(() => ({ execFileSync: vi.fn() }));
vi.mock("node:child_process", () => ({ execFileSync }));

const user = {
    email: "redirect-test@example.invalid",
    password: "fixture-password",
    fullName: "Redirect Test",
    orgName: "Fixture Org",
};
const fixtureToken = "fixture-access";
const fixtureUserId = "fixture-user";
const fixtureOrgId = "fixture-org";
const signIn = "/auth/signin";

function fakeResponse(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
    return {
        status: () => status,
        ok: () => status >= 200 && status < 300,
        headers: () => headers,
        json: vi.fn(async () => body),
        text: vi.fn(async () => JSON.stringify(body)),
    };
}

type FakeResponse = ReturnType<typeof fakeResponse>;
type Method = "GET" | "POST" | "DELETE";
type SendOptions = { maxRedirects?: number };
type ResponseQueue = Array<FakeResponse | ((options: SendOptions) => FakeResponse)>;

function fakeRequest(responses: ResponseQueue) {
    const sends: Array<{ method: Method; maxRedirects: number | undefined }> = [];
    const send =
        (method: Method) =>
        async (_url: string, options: SendOptions = {}) => {
            sends.push({ method, maxRedirects: options.maxRedirects });
            const next = responses[sends.length - 1];
            if (!next) throw new Error("Fixture received a send after its last response");
            return typeof next === "function" ? next(options) : next;
        };
    const request = {
        get: send("GET"),
        post: send("POST"),
        delete: send("DELETE"),
    } as unknown as APIRequestContext;
    return { request, sends };
}

function fakeSignIn(request: APIRequestContext) {
    const page = {
        request,
        goto: async () => {},
        getByLabel: () => ({ fill: async () => {} }),
        getByRole: () => ({ click: async () => {} }),
        waitForResponse: async () => fakeResponse(200),
    } as unknown as Page;
    return signInCanonicalUser(page);
}

function withFakeStack() {
    vi.stubEnv("LIVE_E2E_STACK_SCRIPT", "fixture-script");
    vi.stubEnv("LIVE_E2E_STACK_STATE", "fixture-state");
}

function userLookup() {
    return fakeResponse(200, [{ id: fixtureUserId, email: user.email }]);
}

function setupBeforeLogin() {
    return [fakeResponse(202), fakeResponse(200, { access_token: fixtureToken }), userLookup()];
}

function setupBeforeOnboard() {
    return [...setupBeforeLogin(), fakeResponse(200, { access_token: fixtureToken })];
}

function rejectionMessage(result: Promise<unknown>) {
    return result.then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : ""),
    );
}

const register = (request: APIRequestContext) => registerUser(request, user.email, user.password);
const login = (request: APIRequestContext) => loginUser(request, user.email, user.password);
const dropOrg = (request: APIRequestContext) => dropAutoOrg(request, user.email, fixtureToken);
const setup = (request: APIRequestContext) => {
    withFakeStack();
    return setupUser(request, user);
};

type RedirectSite = {
    site: string;
    method: Method;
    before?: () => FakeResponse[];
    run: (request: APIRequestContext) => Promise<unknown>;
};

const redirectSites: RedirectSite[] = [
    { site: "registerUser", method: "POST", run: register },
    { site: "loginUser", method: "POST", run: login },
    { site: "dropAutoOrg list", method: "GET", before: () => [userLookup()], run: dropOrg },
    {
        site: "dropAutoOrg members",
        method: "GET",
        before: () => [userLookup(), fakeResponse(200, [{ id: fixtureOrgId }])],
        run: dropOrg,
    },
    {
        site: "dropAutoOrg delete",
        method: "DELETE",
        before: () => [
            userLookup(),
            fakeResponse(200, [{ id: fixtureOrgId }]),
            fakeResponse(200, [{ user_id: fixtureUserId, role: "owner" }]),
        ],
        run: dropOrg,
    },
    {
        site: "onboardOrg",
        method: "POST",
        run: (request) => onboardOrg(request, fixtureToken, user.orgName),
    },
    { site: "signInCanonicalUser initial session", method: "GET", run: fakeSignIn },
    {
        site: "signInCanonicalUser polled session",
        method: "GET",
        before: () => [fakeResponse(200)],
        run: fakeSignIn,
    },
    { site: "getSuperuserToken", method: "POST", run: getSuperuserToken },
    {
        site: "userIdByEmail via adminUserLookup",
        method: "GET",
        run: (request) => userIdByEmail(request, user.email, fixtureToken),
    },
    { site: "setupUser register", method: "POST", run: setup },
    {
        site: "setupUser superuser-login",
        method: "POST",
        before: () => [fakeResponse(202)],
        run: setup,
    },
    {
        site: "setupUser user-lookup",
        method: "GET",
        before: () => [fakeResponse(202), fakeResponse(200, { access_token: fixtureToken })],
        run: setup,
    },
    { site: "setupUser login", method: "POST", before: setupBeforeLogin, run: setup },
    { site: "setupUser onboard", method: "POST", before: setupBeforeOnboard, run: setup },
    {
        site: "setupUser relogin",
        method: "POST",
        before: () => [...setupBeforeOnboard(), fakeResponse(400, { error: true })],
        run: setup,
    },
    {
        site: "provisionUser",
        method: "POST",
        run: (request) => provisionUser(request, fixtureToken, "redirect-test"),
    },
];

afterEach(() => {
    vi.unstubAllEnvs();
    execFileSync.mockReset();
});

describe("first responses in live helpers", () => {
    it("loginUser rejects a 307 before accepting a redirected onboarding answer", async () => {
        const first = fakeResponse(307, {}, { location: signIn });
        const target = fakeResponse(200, { needs_onboarding: true });
        const { request, sends } = fakeRequest([
            ({ maxRedirects }) => (maxRedirects === undefined ? target : first),
        ]);
        const result = login(request).then(() => true);

        await expect(result).rejects.toThrow(/307.*Location: \/auth\/signin/u);
        expect(sends.length).toBe(1);
        expect(sends[0]?.maxRedirects).toBe(0);
        expect(first.json.mock.calls.length + first.text.mock.calls.length).toBe(0);
        expect(target.json.mock.calls.length + target.text.mock.calls.length).toBe(0);
    });

    it.each(redirectSites)(
        "$site pins its request and refuses its first 307 before reading the body",
        async ({ method, before, run }) => {
            const prior = before?.() ?? [];
            const first = fakeResponse(307, {}, { location: signIn });
            const { request, sends } = fakeRequest([...prior, first]);
            const message = await rejectionMessage(run(request));
            const recordedMaxRedirects = sends[prior.length]?.maxRedirects;
            const isExpectedRedirectError = /\b307\b.*Location: \/auth\/signin$/u.test(message);

            expect.soft(sends[prior.length]?.method === method).toBe(true);
            expect.soft(recordedMaxRedirects).toBe(0);
            expect.soft(isExpectedRedirectError).toBe(true);
            expect.soft(first.json.mock.calls.length + first.text.mock.calls.length).toBe(0);
            expect.soft(sends.length).toBe(prior.length + 1);
        },
    );

    it("loginUser accepts a direct non-redirect login", async () => {
        const response = fakeResponse(200, { needs_onboarding: true });
        const { request, sends } = fakeRequest([response]);

        const result = await login(request);

        expect(result.needs_onboarding === true).toBe(true);
        expect(response.json.mock.calls.length).toBe(1);
        expect(sends.length).toBe(1);
    });

    it("getSuperuserToken returns null for a direct non-redirect failure", async () => {
        const response = fakeResponse(401);
        const { request, sends } = fakeRequest([response]);

        expect((await getSuperuserToken(request)) === null).toBe(true);
        expect(response.json.mock.calls.length + response.text.mock.calls.length).toBe(0);
        expect(sends.length).toBe(1);
    });

    it("setupUser continues after a direct onboard 400 and returns the relogin result", async () => {
        const reloginToken = "fixture-relogin";
        const { request, sends } = fakeRequest([
            ...setupBeforeOnboard(),
            fakeResponse(400, { error: true }),
            fakeResponse(200, { access_token: reloginToken }),
        ]);

        const result = await setup(request);

        expect(sends.length).toBe(6);
        expect(execFileSync.mock.calls.length).toBe(1);
        expect(result.steps.includes("onboard 400 body=error")).toBe(true);
        expect(result.steps.includes("relogin 200 token=present body=json")).toBe(true);
        expect(result.token === reloginToken).toBe(true);
    });

    it("registerUser refuses a redirect with a missing Location", async () => {
        const response = fakeResponse(300);
        const { request, sends } = fakeRequest([response]);

        const message = await rejectionMessage(register(request));

        expect(/\b300\b/u.test(message)).toBe(true);
        // The legacy register assertion already refuses these responses with status alone.
        expect(message.endsWith("Location: <missing>")).toBe(sends[0]?.maxRedirects === 0);
        expect(response.json.mock.calls.length + response.text.mock.calls.length).toBe(0);
        expect(sends.length).toBe(1);
    });

    it("registerUser redacts sensitive Location components", async () => {
        const sensitive = [
            "fixture-name",
            "fixture-pass",
            "fixture-path",
            "fixture-query",
            "fixture-fragment",
        ];
        const [username, password, path, query, fragment] = sensitive;
        for (const [pathname, safeLocation] of [
            [signIn, signIn],
            [`/${path}`, "<redacted>"],
        ]) {
            const location = `https://${username}:${password}@example.invalid${pathname}?value=${query}#${fragment}`;
            const response = fakeResponse(399, {}, { location });
            const { request, sends } = fakeRequest([response]);

            const message = await rejectionMessage(register(request));

            expect(/\b399\b/u.test(message)).toBe(true);
            expect(sensitive.some((component) => message.includes(component))).toBe(false);
            expect(message.includes("example.invalid")).toBe(false);
            expect(message.endsWith(`Location: ${safeLocation}`)).toBe(
                sends[0]?.maxRedirects === 0,
            );
            expect(response.json.mock.calls.length + response.text.mock.calls.length).toBe(0);
            expect(sends.length).toBe(1);
        }
    });
});
