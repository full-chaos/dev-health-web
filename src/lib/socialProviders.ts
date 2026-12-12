import "server-only";

import { logger } from "@/lib/logger";
import { processMemo } from "@/lib/processMemo";

export type SocialProviderKey = "github" | "google" | "gitlab";

export type ConfiguredSocialProvider = {
    readonly key: SocialProviderKey;
    readonly clientId: string;
    readonly clientSecret: string;
};

type SocialEnv = {
    readonly AUTH_GITHUB_ID?: string | undefined;
    readonly AUTH_GITHUB_SECRET?: string | undefined;
    readonly AUTH_GOOGLE_ID?: string | undefined;
    readonly AUTH_GOOGLE_SECRET?: string | undefined;
    readonly AUTH_GITLAB_ID?: string | undefined;
    readonly AUTH_GITLAB_SECRET?: string | undefined;
};

const PROVIDER_ORDER: readonly SocialProviderKey[] = ["github", "google", "gitlab"];
// Per process, not per bundle: the route handlers and the page render are separate bundles (processMemo).
// Bounded by design: keys are at most the configured provider names.
const warned = processMemo<true>("socialProviderWarned");

// JS trim() keeps some Unicode White_Space (U+0085 NEXT LINE): a value made only of White_Space is unset.
const ONLY_WHITE_SPACE = /^\p{White_Space}*$/u;

function valueOf(env: SocialEnv, key: SocialProviderKey, half: "ID" | "SECRET"): string {
    const name = `AUTH_${key.toUpperCase()}_${half}` as keyof SocialEnv;
    const value = (env[name] ?? "").trim();
    return ONLY_WHITE_SPACE.test(value) ? "" : value;
}

/**
 * The social sign-in providers that can complete: the client id AND the client secret are both set.
 * The one definition behind the registered Auth.js providers and the sign-in button list, so the two
 * cannot drift (an id without a secret used to list a button that fails after the click). A provider
 * with one half set is skipped with one warn line per process: its name and the missing half only.
 */
export function configuredSocialProviders(env: SocialEnv): ConfiguredSocialProvider[] {
    const providers: ConfiguredSocialProvider[] = [];
    for (const key of PROVIDER_ORDER) {
        const clientId = valueOf(env, key, "ID");
        const clientSecret = valueOf(env, key, "SECRET");
        if (clientId && clientSecret) {
            providers.push({ key, clientId, clientSecret });
        } else if ((clientId || clientSecret) && !warned.has(key)) {
            warned.set(key, true);
            logger.warn(
                {
                    module: "social-providers",
                    provider: key,
                    missing: clientId ? "secret" : "id",
                },
                "social sign-in provider skipped: its client id and client secret must both be set",
            );
        }
    }
    return providers;
}
