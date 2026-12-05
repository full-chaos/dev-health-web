/**
 * CHAOS-14910 (part 2 of CHAOS-9853): a social sign-in provider is registered, and its sign-in button listed, only when its client
 * id AND its client secret are both set. These run the REAL next-auth handlers: `GET /api/auth/providers` lists the registered
 * providers, `getAvailableSocialProviders()` is what the sign-in and sign-up pages pass to the buttons.
 * Four environments rotate the four states (id only, secret only, both, none) over the three providers, so every provider is seen
 * in every state.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
