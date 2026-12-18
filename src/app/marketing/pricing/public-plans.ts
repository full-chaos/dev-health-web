import { z } from "zod";

const limit = z.int().nonnegative().nullable();
const defaults = z.object({
    max_repos: limit,
    max_users: limit,
    max_work_items: limit,
    backfill_days: limit,
    trial_days: limit,
    priority_support: z.boolean(),
});
export type PlanDefaults = z.infer<typeof defaults>;

// Compatibility fallback for missing plans, older Ops releases and catalog outages.
// Mirrors Ops licensing.TierLimits, FeaturesForTier and billing.defaultTrialDays.
// null means no limit for capacity fields and no trial for trial_days.
const baseline = {
    community: {
        max_repos: 3,
        max_users: 5,
        max_work_items: 1000,
        backfill_days: 30,
        trial_days: null,
        priority_support: false,
    },
    team: {
        max_repos: 10,
        max_users: 20,
        max_work_items: 10000,
        backfill_days: 90,
        trial_days: 14,
        priority_support: false,
    },
    enterprise: {
        max_repos: null,
        max_users: null,
        max_work_items: null,
        backfill_days: null,
        trial_days: null,
        priority_support: true,
    },
} satisfies Record<string, PlanDefaults>;

const publicPlan = z.object({
    key: z.string(),
    tier: z.string().optional(),
    is_active: z.literal(true),
    public_defaults: z.unknown().optional(),
    prices: z.array(z.object({ is_active: z.boolean() })).catch([]),
});

export function publicPlans(catalog: unknown) {
    const active = (Array.isArray(catalog) ? catalog : []).flatMap((row) => {
        const parsed = publicPlan.safeParse(row);
        return parsed.success ? [parsed.data] : [];
    });
    function resolve(key: keyof typeof baseline) {
        // A deployment may use custom plan keys. Public limits belong to the
        // normalized tier, while checkout availability still uses the standard plan.
        const rows = active.filter((row) => (row.tier ?? row.key) === key);
        const standard = rows.find((row) => row.key === key);
        const values = defaults.safeParse((standard ?? rows[0])?.public_defaults);
        return {
            limits: values.success ? values.data : baseline[key],
            hasActivePrice: standard?.prices.some((price) => price.is_active) === true,
        };
    }
    return {
        community: resolve("community"),
        team: resolve("team"),
        enterprise: resolve("enterprise"),
    };
}
