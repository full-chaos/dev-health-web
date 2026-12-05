/**
 * CHAOS-14910 (part 2 of CHAOS-9853): a social sign-in provider is registered, and its sign-in button listed, only when its client
 * id AND its client secret are both set. These run the REAL next-auth handlers: `GET /api/auth/providers` lists the registered
 * providers, `getAvailableSocialProviders()` is what the sign-in and sign-up pages pass to the buttons.
 * Four environments rotate the four states (id only, secret only, both, none) over the three providers, so every provider is seen
 * in every state.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { processMemo } from "@/lib/processMemo";

const warnings = vi.hoisted(() => [] as { fields: unknown; message: string | undefined }[]);
vi.mock("@/lib/logger", () => {
    const make = (): Record<string, unknown> => ({
        trace: () => undefined,
        debug: () => undefined,
        info: () => undefined,
        warn: (fields: unknown, message?: string) => {
            warnings.push({ fields, message });
        },
        error: () => undefined,
        fatal: () => undefined,
        child: () => make(),
    });
    return { logger: make() };
});

const PROVIDERS = ["github", "google", "gitlab"] as const;
const STATES = ["id only", "secret only", "both", "none"] as const;
type State = (typeof STATES)[number];

function stateOf(environment: number, provider: number): State {
    return STATES[(environment + provider) % STATES.length] as State;
}

function applyEnvironment(environment: number): void {
    PROVIDERS.forEach((provider, index) => {
        const key = provider.toUpperCase();
        delete process.env[`AUTH_${key}_ID`];
        delete process.env[`AUTH_${key}_SECRET`];
        const state = stateOf(environment, index);
        if (state === "id only" || state === "both")
            vi.stubEnv(`AUTH_${key}_ID`, `fixture-${provider}-client`);
        if (state === "secret only" || state === "both")
            vi.stubEnv(`AUTH_${key}_SECRET`, `fixture-${provider}-secret`);
    });
}

beforeEach(() => {
    warnings.length = 0;
    processMemo<true>("socialProviderWarned").clear();
    vi.resetModules();
    vi.stubEnv("AUTH_SECRET", "social-providers-test-secret-social-providers");
    vi.stubEnv("AUTH_URL", "http://localhost:3000/api/auth");
});
afterEach(() => {
    vi.unstubAllEnvs();
});

describe("a social sign-in provider needs its client id and its client secret (CHAOS-14910)", () => {
    for (const environment of [0, 1, 2, 3]) {
        it(`environment ${environment}: registered providers and button list follow id AND secret`, async () => {
            applyEnvironment(environment);
            const bothSet = PROVIDERS.filter((_, index) => stateOf(environment, index) === "both");
            const { getAvailableSocialProviders } = await import("@/lib/auth");
            const { GET } = (await import("@/app/api/auth/[...nextauth]/route")) as unknown as {
                GET: (request: NextRequest) => Promise<Response>;
            };
            const registered = Object.keys(
                (await (
                    await GET(new NextRequest("http://localhost:3000/api/auth/providers"))
                ).json()) as Record<string, unknown>,
            ).filter((id) => (PROVIDERS as readonly string[]).includes(id));

            const states = PROVIDERS.map(
                (provider, index) => `${provider}: ${stateOf(environment, index)}`,
            );
            expect(getAvailableSocialProviders(), `buttons with ${states.join(", ")}`).toEqual(
                bothSet,
            );
            expect(registered.sort(), `registered with ${states.join(", ")}`).toEqual(
                [...bothSet].sort(),
            );
        });
    }
});

// CHAOS-14941: JS trim() keeps U+0085 (NEXT LINE), which Unicode counts as White_Space. A value made only of White_Space is unset.
const NEXT_LINE = String.fromCodePoint(0x85);
const LINE_SEPARATOR = String.fromCodePoint(0x2028);

async function registeredAndListed(): Promise<{ registered: string[]; listed: string[] }> {
    const { getAvailableSocialProviders } = await import("@/lib/auth");
    const { GET } = (await import("@/app/api/auth/[...nextauth]/route")) as unknown as {
        GET: (request: NextRequest) => Promise<Response>;
    };
    const registered = Object.keys(
        (await (
            await GET(new NextRequest("http://localhost:3000/api/auth/providers"))
        ).json()) as Record<string, unknown>,
    ).filter((id) => (PROVIDERS as readonly string[]).includes(id));
    return { registered, listed: getAvailableSocialProviders() };
}

function clearSocialEnv(): void {
    for (const provider of PROVIDERS) {
        delete process.env[`AUTH_${provider.toUpperCase()}_ID`];
        delete process.env[`AUTH_${provider.toUpperCase()}_SECRET`];
    }
}

describe("a social credential made only of whitespace is unset (CHAOS-14941)", () => {
    it("an id of U+0085 alone with a secret: not registered, not listed, one warn for the missing id", async () => {
        clearSocialEnv();
        vi.stubEnv("AUTH_GITLAB_ID", NEXT_LINE);
        vi.stubEnv("AUTH_GITLAB_SECRET", "fixture-gitlab-secret");

        const { registered, listed } = await registeredAndListed();

        expect(registered).not.toContain("gitlab");
        expect(listed).not.toContain("gitlab");
        const gitlabWarnings = warnings.filter(
            (warning) => (warning.fields as { provider?: string }).provider === "gitlab",
        );
        expect(gitlabWarnings).toHaveLength(1);
        expect(gitlabWarnings[0]?.fields).toMatchObject({ provider: "gitlab", missing: "id" });
    });

    it("both halves made only of whitespace: not registered, not listed, no warn", async () => {
        clearSocialEnv();
        vi.stubEnv("AUTH_GITHUB_ID", ` ${NEXT_LINE}${LINE_SEPARATOR}`);
        vi.stubEnv("AUTH_GITHUB_SECRET", `${NEXT_LINE}${NEXT_LINE}`);

        const { registered, listed } = await registeredAndListed();

        expect(registered).not.toContain("github");
        expect(listed).not.toContain("github");
        expect(
            warnings.filter(
                (warning) => (warning.fields as { provider?: string }).provider === "github",
            ),
        ).toHaveLength(0);
    });

    it("a real id and secret still register (guard)", async () => {
        clearSocialEnv();
        vi.stubEnv("AUTH_GOOGLE_ID", "fixture-google-client");
        vi.stubEnv("AUTH_GOOGLE_SECRET", "fixture-google-secret");

        const { registered, listed } = await registeredAndListed();

        expect(registered).toContain("google");
        expect(listed).toEqual(["google"]);
    });
});

describe("the skip warn names the provider and the missing half only (CHAOS-14941 Q3)", () => {
    it("a half-set provider's warn holds no credential value", async () => {
        clearSocialEnv();
        vi.stubEnv("AUTH_GITHUB_ID", "fixture-github-client-q3");

        await registeredAndListed();

        const github = warnings.filter(
            (warning) => (warning.fields as { provider?: string }).provider === "github",
        );
        expect(github).toHaveLength(1);
        expect(github[0]?.fields).toEqual({
            module: "social-providers",
            provider: "github",
            missing: "secret",
        });
        expect(JSON.stringify(github[0])).not.toContain("fixture-github-client-q3");
    });
});

describe("the half-set warn is once per process, not per bundle (CHAOS-14939)", () => {
    it("two copies of the helper (two bundles) warn once for one half-set provider", async () => {
        const env = { AUTH_GITHUB_ID: "fixture-github-client-bundles" };

        vi.resetModules();
        const routeCopy = await import("@/lib/socialProviders");
        vi.resetModules();
        const pageCopy = await import("@/lib/socialProviders");
        expect(pageCopy).not.toBe(routeCopy);
        routeCopy.configuredSocialProviders(env);
        pageCopy.configuredSocialProviders(env);

        expect(
            warnings.filter(
                (warning) => (warning.fields as { provider?: string }).provider === "github",
            ),
        ).toHaveLength(1);
    });
});
