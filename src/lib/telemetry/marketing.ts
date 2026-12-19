// Shared wire contract. A public counter has no property bag or identity envelope.
export const marketingSteps = [
    "sample_shown",
    "sample_activated",
    "sample_opened",
    "sample_direct",
    "evidence_viewed",
    "community_shown",
    "community_selected",
    "team_shown",
    "team_selected",
    "enterprise_shown",
    "enterprise_selected",
    "guide_outbound",
] as const;

export type MarketingStep = (typeof marketingSteps)[number];

export function isMarketingStep(value: unknown): value is MarketingStep {
    return marketingSteps.some((step) => step === value);
}
