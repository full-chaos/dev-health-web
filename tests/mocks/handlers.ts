/**
 * MSW v2 request handlers for Playwright e2e tests.
 *
 * These handlers replace the inline DEV_HEALTH_TEST_MODE conditionals that
 * were previously scattered across production components.  The Express mock
 * server (http-server.ts) mounts them on port 8000, which is the default
 * BACKEND_URL that the Next.js proxy middleware rewrites to.
 */

import { http, HttpResponse } from "msw";
import { getEntitlementScenario } from "./entitlementScenario";
import {
    mockBearerClaims,
    mockExpiringPair,
    mockPair,
    mockPrincipal,
    type MockWho,
} from "./mockTokens";
import {
    getPagerDutySyncConfig,
    pagerDutyHandlers,
    updatePagerDutySyncConfig,
    withPagerDutyCredentials,
    withPagerDutySyncConfigs,
} from "./pagerdutyScenario";

import type {
    LoginResponseBody,
    TokenValidateResponseBody,
    TokenRefreshResponseBody,
    OnboardResponseBody,
    UserInfo,
    MockBillingPlan,
    MockCredential,
    MockSyncConfig,
    MockTeam,
    MockIdentity,
    MockCustomerPushSource,
    MockCustomerPushToken,
    MockCustomerPushTokenCreateResponse,
    MockCustomerPushBatchDetail,
} from "./types";

import {
    reviewHeatmapSample,
    hotspotHeatmapSample,
    churnHotspotContributors,
    sankeyStateTransitionSample,
    sankeyHotspotNodes,
    sankeyHotspotLinks,
    sankeyExpenseNodes,
    sankeyExpenseLinks,
    sankeyInvestmentNodes,
    sankeyInvestmentLinks,
} from "../../src/data/devHealthOpsSample";

import {
    aiAttributedPrsResponse,
    aiAttributionOverviewResponse,
    aiComparisonResponse,
    aiGovernanceSummaryResponse,
    aiImpactSummaryResponse,
    aiOpportunitiesResponse,
    aiReviewLoadResponse,
    aiRiskBreakdownResponse,
    catalogValuesResponse,
    resolveAIMode,
    type AIScopeVars,
} from "./aiSample";

const investmentMixSample = {
    theme_distribution: {
        feature_delivery: 644.6,
        maintenance: 606,
        operational: 423.6,
        quality: 550.2,
        risk: 125.6,
    },
    subcategory_distribution: {
        "feature_delivery.customer": 320.6,
        "feature_delivery.roadmap": 200.8,
        "feature_delivery.enablement": 123.2,
        "maintenance.debt": 279.2,
        "maintenance.refactor": 250.8,
        "maintenance.upgrade": 76,
        "operational.incident_response": 206,
        "operational.support": 167.2,
        "operational.on_call": 50.4,
        "quality.bugfix": 250.6,
        "quality.testing": 177.4,
        "quality.reliability": 122.2,
        "risk.security": 82.8,
        "risk.compliance": 30.4,
        "risk.vulnerability": 12.4,
    },
    unit: "loc",
};

const workUnitInvestmentsSample = [
    {
        work_unit_id: "wu-41c2a",
        work_unit_type: "story",
        work_unit_name: "PROJ-123: Launch customer onboarding",
        display_name: "PROJ-123: Launch customer onboarding",
        provider: "jira",
        item_type: "issue",
        key: "PROJ-123",
        time_range: { start: "2025-02-01T12:00:00Z", end: "2025-02-03T18:00:00Z" },
        effort: { metric: "work_units", value: 1 },
        change_set: { additions: null, deletions: null, total: 820 },
        investment: {
            themes: {
                feature_delivery: 0.52,
                maintenance: 0.18,
                operational: 0.16,
                quality: 0.1,
                risk: 0.04,
            },
            subcategories: {
                "feature_delivery.customer": 0.32,
                "feature_delivery.roadmap": 0.2,
                "maintenance.refactor": 0.12,
                "maintenance.debt": 0.06,
                "operational.incident_response": 0.1,
                "operational.support": 0.06,
                "quality.testing": 0.1,
                "risk.security": 0.04,
            },
        },
        evidence_quality: { value: 0.78, band: "moderate" },
        evidence: {
            textual: [
                {
                    type: "text_phrase",
                    phrase: "feature launch",
                    source: "issue_title",
                },
            ],
            structural: [{ type: "work_item_type", work_item_type: "story", count: 3 }],
            contextual: [
                {
                    type: "time_range",
                    start: "2025-02-01T12:00:00Z",
                    end: "2025-02-03T18:00:00Z",
                    span_days: 2.25,
                    score: 0.64,
                },
                { type: "repo_scope", repo_ids: ["repo:web-app"] },
                { type: "team_scope", team_ids: ["growth"], team_names: ["Growth"] },
            ],
        },
    },
    {
        work_unit_id: "wu-53a17",
        work_unit_type: "pr",
        work_unit_name: "Refactor debt cleanup",
        display_name: "github:pr:#482 Refactor debt cleanup",
        provider: "github",
        item_type: "pr",
        key: "#482",
        time_range: { start: "2025-02-02T09:00:00Z", end: "2025-02-04T16:30:00Z" },
        effort: { metric: "work_units", value: 1 },
        change_set: { additions: null, deletions: null, total: 540 },
        investment: {
            themes: {
                feature_delivery: 0.12,
                maintenance: 0.58,
                operational: 0.08,
                quality: 0.18,
                risk: 0.04,
            },
            subcategories: {
                "feature_delivery.enablement": 0.12,
                "maintenance.debt": 0.3,
                "maintenance.refactor": 0.18,
                "maintenance.upgrade": 0.1,
                "operational.support": 0.08,
                "quality.bugfix": 0.12,
                "quality.reliability": 0.06,
                "risk.compliance": 0.04,
            },
        },
        evidence_quality: { value: 0.84, band: "high" },
        evidence: {
            textual: [],
            structural: [{ type: "work_item_type", work_item_type: "chore", count: 2 }],
            contextual: [
                {
                    type: "time_range",
                    start: "2025-02-02T09:00:00Z",
                    end: "2025-02-04T16:30:00Z",
                    span_days: 2.3,
                    score: 0.72,
                },
                { type: "repo_scope", repo_ids: ["repo:core-api"] },
                { type: "team_scope", team_ids: ["core"], team_names: ["Core"] },
            ],
        },
    },
    {
        work_unit_id: "wu-7ed90",
        work_unit_type: "incident",
        work_unit_name: "Hotfix on-call regression",
        display_name: "INC-77: Hotfix on-call regression",
        provider: "pagerduty",
        item_type: "incident",
        key: "INC-77",
        time_range: { start: "2025-02-05T08:00:00Z", end: "2025-02-06T20:00:00Z" },
        effort: { metric: "work_units", value: 1 },
        change_set: { additions: null, deletions: null, total: 310 },
        investment: {
            themes: {
                feature_delivery: 0.06,
                maintenance: 0.12,
                operational: 0.6,
                quality: 0.18,
                risk: 0.04,
            },
            subcategories: {
                "feature_delivery.customer": 0.06,
                "maintenance.debt": 0.12,
                "operational.incident_response": 0.4,
                "operational.on_call": 0.12,
                "operational.support": 0.08,
                "quality.reliability": 0.1,
                "quality.bugfix": 0.08,
                "risk.vulnerability": 0.04,
            },
        },
        evidence_quality: { value: 0.55, band: "low" },
        evidence: {
            textual: [{ type: "text_phrase", phrase: "hotfix", source: "pr_title" }],
            structural: [{ type: "work_item_type", work_item_type: "incident", count: 1 }],
            contextual: [
                {
                    type: "time_range",
                    start: "2025-02-05T08:00:00Z",
                    end: "2025-02-06T20:00:00Z",
                    span_days: 1.5,
                    score: 0.44,
                },
                { type: "repo_scope", repo_ids: ["repo:infra"] },
                { type: "team_scope", team_ids: ["infra"], team_names: ["Infra"] },
            ],
        },
    },
];

const cycleBreakdownFlameSample = {
    mode: "cycle_breakdown",
    unit: "hours",
    root: {
        name: "Total Cycle Time",
        value: 847.2,
        children: [
            {
                name: "In Progress",
                value: 412.5,
                children: [
                    { name: "Development", value: 245.3 },
                    { name: "Code Review", value: 98.7 },
                    { name: "Testing", value: 68.5 },
                ],
            },
            {
                name: "Waiting",
                value: 312.4,
                children: [
                    { name: "Waiting for Review", value: 156.2 },
                    { name: "Blocked", value: 89.1 },
                    { name: "Waiting for Deploy", value: 67.1 },
                ],
            },
            {
                name: "Review",
                value: 122.3,
                children: [
                    { name: "Initial Review", value: 78.4 },
                    { name: "Re-review", value: 43.9 },
                ],
            },
        ],
    },
    meta: {
        window_start: "2025-01-01",
        window_end: "2025-01-30",
        filters: {},
        notes: ["Sample data for demonstration"],
    },
};

const codeHotspotsFlameSample = {
    mode: "code_hotspots",
    unit: "changes",
    root: {
        name: "All Repositories",
        value: 1247,
        children: [
            {
                name: "dev-health-ops",
                value: 523,
                children: [
                    {
                        name: "src/api",
                        value: 234,
                        children: [
                            { name: "routes.py", value: 89 },
                            { name: "services/", value: 78 },
                            { name: "middleware.py", value: 67 },
                        ],
                    },
                    {
                        name: "src/processors",
                        value: 178,
                        children: [
                            { name: "sync.py", value: 92 },
                            { name: "local.py", value: 86 },
                        ],
                    },
                    { name: "src/metrics", value: 111 },
                ],
            },
            {
                name: "dev-health-web",
                value: 412,
                children: [
                    {
                        name: "src/components",
                        value: 245,
                        children: [
                            { name: "charts/", value: 134 },
                            { name: "work/", value: 78 },
                            { name: "navigation/", value: 33 },
                        ],
                    },
                    {
                        name: "src/lib",
                        value: 167,
                        children: [
                            { name: "api.ts", value: 56 },
                            { name: "graphql/", value: 62 },
                            { name: "filters/", value: 49 },
                        ],
                    },
                ],
            },
            {
                name: "atlassian",
                value: 312,
                children: [
                    { name: "src/client", value: 156 },
                    { name: "src/schema", value: 98 },
                    { name: "tests/", value: 58 },
                ],
            },
        ],
    },
    meta: {
        window_start: "2025-01-01",
        window_end: "2025-01-30",
        filters: {},
        notes: ["Sample data for demonstration"],
    },
};

const throughputFlameSample = {
    mode: "throughput",
    unit: "items",
    root: {
        name: "Completed Work",
        value: 156,
        children: [
            {
                name: "Features",
                value: 67,
                children: [
                    { name: "Customer Requests", value: 34 },
                    { name: "Roadmap Items", value: 22 },
                    { name: "Internal Tools", value: 11 },
                ],
            },
            {
                name: "Bug Fixes",
                value: 48,
                children: [
                    { name: "Critical", value: 8 },
                    { name: "High Priority", value: 18 },
                    { name: "Normal", value: 22 },
                ],
            },
            {
                name: "Maintenance",
                value: 28,
                children: [
                    { name: "Dependency Updates", value: 12 },
                    { name: "Refactoring", value: 10 },
                    { name: "Documentation", value: 6 },
                ],
            },
            {
                name: "Tech Debt",
                value: 13,
                children: [
                    { name: "Performance", value: 7 },
                    { name: "Code Quality", value: 6 },
                ],
            },
        ],
    },
    meta: {
        window_start: "2025-01-01",
        window_end: "2025-01-30",
        filters: {},
        notes: ["Sample data for demonstration"],
    },
};

const sampleCapacityForecast = {
    forecastId: "sample-forecast-001",
    computedAt: "2026-01-29T12:00:00Z",
    teamId: "team-alpha",
    workScopeId: "project-main",
    backlogSize: 47,
    targetItems: 47,
    p50Date: "2026-02-10",
    p85Date: "2026-02-17",
    p95Date: "2026-02-25",
    p50Days: 12,
    p85Days: 19,
    p95Days: 27,
    throughputMean: 3.2,
    throughputStddev: 1.8,
    historyDays: 90,
    insufficientHistory: false,
    highVariance: false,
    // CHAOS-12707: a stored distribution, so the page draws its curve. Its last bin is the horizon
    // (day 365): the runs that did not finish, which stretch the day axis at phone width.
    completionDistribution: {
        horizonDays: 365,
        runs: 10000,
        unfinishedRuns: 500,
        days: [
            { value: 6, count: 1000, cumulativeShare: 0.1 },
            { value: 12, count: 4000, cumulativeShare: 0.5 },
            { value: 19, count: 3500, cumulativeShare: 0.85 },
            { value: 27, count: 1000, cumulativeShare: 0.95 },
            { value: 365, count: 500, cumulativeShare: 0.95 },
        ],
    },
};

function operatingReviewMetric(
    key: string,
    label: string,
    value: number,
    unit: string,
    priorValue: number,
    status: "changed" | "improved" | "worsened" | "unchanged",
) {
    const absolute = value - priorValue;
    return {
        key,
        label,
        value,
        unit,
        delta: {
            value,
            priorValue,
            absolute,
            percent: priorValue === 0 ? null : absolute / priorValue,
            status,
        },
    };
}

function operatingReviewResponse(
    orgId: string,
    input?: { teamId?: string | null; weekStart?: string },
) {
    const weekStart = input?.weekStart ?? "2026-05-18";
    return {
        orgId,
        teamId: input?.teamId ?? null,
        weekStart,
        priorWeekStart: "2026-05-11",
        sections: [
            {
                key: "delivery_movement",
                title: "Delivery movement",
                metrics: [
                    operatingReviewMetric("throughput", "Throughput", 42, "items", 38, "improved"),
                ],
                improved: ["Throughput increased without expanding WIP."],
                worsened: [],
                changed: ["Cycle time held steady week over week."],
            },
            {
                key: "investment",
                title: "Investment",
                sizing: {
                    measure: "ISSUE_SIZE",
                    sizingCoverage: 0.25,
                    unsizedUnitCount: 3,
                    workUnitCount: 4,
                },
                metrics: [
                    operatingReviewMetric(
                        "feature_delivery_work",
                        "Feature delivery",
                        48,
                        "issue size",
                        41,
                        "improved",
                    ),
                    operatingReviewMetric(
                        "operational_work",
                        "Operational / support",
                        16,
                        "issue size",
                        17,
                        "unchanged",
                    ),
                    operatingReviewMetric(
                        "maintenance_work",
                        "Maintenance / tech debt",
                        14,
                        "issue size",
                        18,
                        "improved",
                    ),
                    operatingReviewMetric(
                        "quality_work",
                        "Quality / reliability",
                        12,
                        "issue size",
                        10,
                        "changed",
                    ),
                    operatingReviewMetric(
                        "risk_work",
                        "Risk / security",
                        6,
                        "issue size",
                        6,
                        "unchanged",
                    ),
                ],
                improved: ["Feature delivery took a larger share of the work."],
                worsened: [],
                changed: [],
            },
            {
                key: "ai_workflow_intelligence",
                title: "AI Workflow Intelligence",
                metrics: [
                    operatingReviewMetric(
                        "ai_assisted_pr_ratio",
                        "AI-assisted PR ratio",
                        26,
                        "%",
                        22,
                        "changed",
                    ),
                    operatingReviewMetric(
                        "ai_review_amplification",
                        "Review amplification",
                        1.4,
                        "×",
                        1.2,
                        "worsened",
                    ),
                    operatingReviewMetric(
                        "ai_test_gap_rate",
                        "AI test gap rate",
                        18,
                        "%",
                        21,
                        "improved",
                    ),
                ],
                improved: [
                    "AI-attributed test gap rate moved down while attribution coverage stayed available.",
                ],
                worsened: ["Review amplification rose for AI-attributed pull requests."],
                changed: [
                    "Automation candidates are available with Work Graph evidence drilldowns.",
                ],
            },
        ],
        recommendations: [
            "Review AI workflow evidence for high-amplification PRs before adding more automation.",
        ],
        recommendationsEmptyState: "No rule-engine recommendations for this week.",
    };
}

// ---------------------------------------------------------------------------
// People search
// ---------------------------------------------------------------------------

const SAMPLE_PEOPLE = [
    {
        person_id: "person-123",
        display_name: "Alex Harper",
        identities: [{ provider: "github", handle: "aharper" }],
        active: true,
    },
    {
        person_id: "person-456",
        display_name: "Jordan Lee",
        identities: [{ provider: "github", handle: "jlee" }],
        active: true,
    },
    {
        person_id: "person-789",
        display_name: "Sam Rivera",
        identities: [{ provider: "gitlab", handle: "srivera" }],
        active: true,
    },
];

// ---------------------------------------------------------------------------
// Sankey mode → response mapping
// ---------------------------------------------------------------------------

const SANKEY_RESPONSES: Record<
    string,
    { nodes: unknown[]; links: unknown[]; label: string; unit: string }
> = {
    state: {
        nodes: sankeyStateTransitionSample
            .flatMap((t) => [
                { name: t.fromStatus, group: "status" },
                { name: t.toStatus, group: "status" },
            ])
            .filter((n, i, arr) => arr.findIndex((x) => x.name === n.name) === i),
        links: sankeyStateTransitionSample.map((t) => ({
            source: t.fromStatus,
            target: t.toStatus,
            value: t.count,
        })),
        label: "State transitions",
        unit: "items",
    },
    hotspot: {
        nodes: sankeyHotspotNodes,
        links: sankeyHotspotLinks,
        label: "Code hotspots",
        unit: "changes",
    },
    expense: {
        nodes: sankeyExpenseNodes,
        links: sankeyExpenseLinks,
        label: "Investment expense",
        unit: "items",
    },
    investment: {
        nodes: sankeyInvestmentNodes,
        links: sankeyInvestmentLinks,
        label: "Investment flow",
        unit: "units",
    },
};

// ---------------------------------------------------------------------------
// Aggregated flame mode → response mapping
// ---------------------------------------------------------------------------

const FLAME_RESPONSES: Record<string, Parameters<typeof HttpResponse.json>[0]> = {
    cycle_breakdown: cycleBreakdownFlameSample,
    code_hotspots: codeHotspotsFlameSample,
    throughput: throughputFlameSample,
};

const SAMPLE_INVOICE = {
    id: "inv-e2e-1",
    org_id: "org-e2e",
    org_name: "Acme Corp",
    subscription_id: "sub-e2e-1",
    stripe_invoice_id: "in_e2e_001",
    stripe_customer_id: "cus_e2e_001",
    status: "open",
    amount_due: 12000,
    amount_paid: 0,
    amount_remaining: 12000,
    currency: "usd",
    period_start: "2026-02-01T00:00:00.000Z",
    period_end: "2026-02-29T23:59:59.000Z",
    hosted_invoice_url: "https://billing.stripe.test/in_e2e_001",
    pdf_url: "https://billing.stripe.test/in_e2e_001.pdf",
    payment_intent_id: null,
    finalized_at: "2026-02-01T00:00:00.000Z",
    paid_at: null,
    voided_at: null,
    attempt_count: 0,
    metadata: {},
    created_at: "2026-02-01T00:00:00.000Z",
    updated_at: "2026-02-01T00:00:00.000Z",
    line_items: [
        {
            id: "line-e2e-1",
            stripe_line_item_id: "il_e2e_1",
            description: "Team plan",
            amount: 12000,
            quantity: 1,
            period_start: "2026-02-01T00:00:00.000Z",
            period_end: "2026-02-29T23:59:59.000Z",
            stripe_price_id: "price_e2e_team",
        },
    ],
};

const SAMPLE_SUBSCRIPTION = {
    id: "sub-e2e-1",
    org_id: "org-e2e",
    status: "active",
    stripe_subscription_id: "sub_e2e_001",
    stripe_customer_id: "cus_e2e_001",
    current_period_start: "2026-02-01T00:00:00.000Z",
    current_period_end: "2026-02-28T23:59:59.000Z",
    cancel_at_period_end: false,
    canceled_at: null,
    trial_start: null,
    trial_end: null,
    plan: { name: "Team", key: "team" },
    price: { interval: "monthly", display_amount: "$49", amount: "4900" },
};

const SAMPLE_REFUND = {
    id: "refund-e2e-1",
    org_id: "org-e2e",
    invoice_id: "inv-e2e-1",
    subscription_id: "sub-e2e-1",
    stripe_refund_id: "re_e2e_001",
    stripe_charge_id: "ch_e2e_001",
    stripe_payment_intent_id: "pi_e2e_001",
    amount: 12000,
    currency: "usd",
    status: "succeeded",
    reason: "requested_by_customer",
    description: "Customer requested refund",
    failure_reason: null,
    initiated_by: "e2e-user-1",
    metadata: {},
    created_at: "2026-02-02T10:00:00.000Z",
    updated_at: "2026-02-02T10:05:00.000Z",
};

const SAMPLE_BILLING_AUDIT = {
    id: "11111111-1111-1111-1111-111111111111",
    org_id: "org-e2e",
    actor_id: "e2e-user-1",
    action: "invoice.void",
    resource_type: "invoice",
    resource_id: "inv-e2e-1",
    description: "Invoice voided",
    stripe_event_id: "evt_e2e_001",
    local_state: {},
    stripe_state: {},
    reconciliation_status: "matched",
    created_at: "2026-02-02T09:00:00.000Z",
};

const MOCK_BILLING_PLANS: MockBillingPlan[] = [
    {
        id: "plan-team",
        key: "team",
        name: "Team",
        description: "Team plan",
        tier: "team",
        is_active: true,
        display_order: 1,
        stripe_product_id: null,
        metadata: {},
        prices: [
            {
                id: "price-team-monthly",
                plan_id: "plan-team",
                interval: "monthly",
                amount: 4900,
                currency: "usd",
                is_active: true,
                stripe_price_id: "price_team_monthly_e2e",
            },
        ],
        bundles: [],
    },
    {
        id: "plan-enterprise",
        key: "enterprise",
        name: "Enterprise",
        description: "Enterprise plan",
        tier: "enterprise",
        is_active: true,
        display_order: 2,
        stripe_product_id: null,
        metadata: {},
        prices: [
            {
                id: "price-enterprise-monthly",
                plan_id: "plan-enterprise",
                interval: "monthly",
                amount: 12900,
                currency: "usd",
                is_active: true,
                stripe_price_id: "price_enterprise_monthly_e2e",
            },
        ],
        bundles: [],
    },
];

const MOCK_ORG_ENTITLEMENTS = {
    org_id: "org-e2e",
    tier: "team",
    licensed_users: null,
    licensed_repos: null,
    features: {
        customer_push_ingest: true,
        // Ask Dev is enabled for the default e2e org so the deterministic
        // CHAOS-3287 Playwright coverage can exercise the real /dev route
        // and persistent window gate, not a stubbed-out "unavailable" state.
        ask_dev: true,
        // CHAOS-3219 W3. An Ask-Dev-enabled organization is provisioned with
        // BOTH overrides -- the acceptance seeder
        // (ops prepare_ask_dev_acceptance.py) turns on `ask_dev` and
        // `ask_dev_contextual_entrypoints` together. Leaving this one unset
        // left the default e2e org in a shape the seeded product does not
        // have, which silently disabled every proposed-context code path
        // (AskDevProvider.setProposedContext returns early without it) --
        // including clarification candidate selection, whose CTA renders
        // regardless.
        ask_dev_contextual_entrypoints: true,
    },
    features_override: null,
    limits_override: null,
    expires_at: null,
    is_valid: true,
    limits: {},
};

const MOCK_CREDENTIALS: MockCredential[] = [
    {
        id: "cred-github-1",
        provider: "github",
        name: "GitHub Token",
        config: {},
        created_at: "2026-01-15T00:00:00.000Z",
    },
];

const MOCK_SYNC_CONFIGS: MockSyncConfig[] = [
    {
        id: "sync-config-edit-repos",
        provider: "github",
        name: "Editable Repos",
        enabled: true,
        credential_id: "cred-github-1",
        sync_targets: ["git"],
        sync_options: { owner: "myorg" },
        is_active: true,
        schedule_cron: null,
        timezone: null,
        initial_sync_depth: 30,
        last_sync_at: null,
        last_sync_success: null,
        last_sync_error: null,
        parent_id: null,
        created_at: "2026-01-15T00:00:00.000Z",
        updated_at: "2026-01-15T00:00:00.000Z",
    },
];
const MOCK_SYNC_JOBS = [
    {
        id: "sync-job-failed-units",
        job_id: "scheduled-job-github",
        status: "failed",
        started_at: "2026-06-25T08:48:36.000Z",
        completed_at: "2026-06-25T12:12:40.000Z",
        duration_seconds: null,
        items_synced: 32,
        error: "Sync run completed with failed units",
        result: {
            dataset_key: "work-items",
            error_category: "rate_limit",
            failed_unit_count: 2,
            total_units: 6,
            failed_unit_ids: ["unit-work-items", "unit-prs"],
        },
        triggered_by: "manual",
        created_at: "2026-06-25T08:48:35.000Z",
    },
    {
        id: "sync-job-running",
        job_id: "scheduled-job-github",
        status: "running",
        started_at: "2026-06-25T12:15:00.000Z",
        completed_at: null,
        duration_seconds: null,
        items_synced: 4,
        error: null,
        result: null,
        triggered_by: "manual",
        created_at: "2026-06-25T12:15:00.000Z",
    },
];
const MOCK_REPOSITORY_SELECTIONS = new Map<string, { owner: string; repos: string[] }>([
    ["sync-config-edit-repos", { owner: "myorg", repos: ["myorg/repo-alpha"] }],
]);
const MOCK_TEAMS: MockTeam[] = [];
const MOCK_IDENTITIES: MockIdentity[] = [];
const MOCK_PEOPLE: (typeof SAMPLE_PEOPLE)[number][] = [];

const MOCK_LLM_DEFAULT_SEED = {
    provider: "anthropic",
    model: "claude-large",
    api_key: "sk-d…1234",
} as const;
let mockLlmDefault: Record<string, string | undefined> | null = { ...MOCK_LLM_DEFAULT_SEED };
// CHAOS-12173: saved settings the configured key cannot decrypt (go-api's 409 llm_settings_undecryptable,
// CHAOS-12172): the default key and/or named purpose overrides; or a transient read failure (500).
let mockLlmUnreadable: { main: boolean; purposes: string[] } | null = null;
let mockLlmTransient = false;
/** `/__test/llm-settings-unreadable`: seed the unreadable or transient state, or reset (default config restored). */
export function setMockLlmUnreadable(seed: {
    unreadable: boolean;
    purposes?: string[];
    transient?: boolean;
}): void {
    mockLlmUnreadable = seed.unreadable
        ? { main: true, purposes: [...(seed.purposes ?? [])] }
        : null;
    mockLlmTransient = seed.transient ?? false;
    if (!seed.unreadable && !seed.transient) mockLlmDefault = { ...MOCK_LLM_DEFAULT_SEED };
}
function mockLlmUnreadableResponse() {
    const state = mockLlmUnreadable;
    if (!state) return null;
    const settings = [
        ...(state.main ? ["api_key"] : []),
        ...state.purposes.map((purpose) => `purpose:${purpose}:api_key`),
    ];
    if (settings.length === 0) return null;
    return HttpResponse.json(
        {
            detail: {
                error: "llm_settings_undecryptable",
                feature: "byo_llm",
                message: "The saved key can no longer be read. Replace or remove it.",
                settings,
                purposes: state.purposes,
            },
        },
        { status: 409 },
    );
}
const mockLlmPurposes: Record<string, Record<string, string | undefined>> = {};
function mockOwnModelBody() {
    return {
        enabled: mockOwnModelEnabled,
        configured: mockLlmDefault !== null || Object.keys(mockLlmPurposes).length > 0,
    };
}
function mockPromptCacheBody() {
    return {
        enabled: mockPromptCacheEnabled,
        configured: mockLlmDefault !== null || Object.keys(mockLlmPurposes).length > 0,
        anthropic:
            mockPromptCacheAnthropic ??
            (mockLlmPurposes.investigate?.provider ?? mockLlmDefault?.provider) === "anthropic",
    };
}
function mockLlmSettingsBody() {
    return {
        ...(mockLlmDefault ?? {}),
        ...(Object.keys(mockLlmPurposes).length > 0 ? { purposes: mockLlmPurposes } : {}),
    };
}

// ACR AI features toggle (CHAOS-10243): one stateful org override, eligible team org.
let mockServiceModelOverride: boolean | null = null;
let mockServiceModelManaged = false;
// Own-model toggle (CHAOS-10283): one stateful flag; "configured" follows the saved BYO config below.
let mockOwnModelEnabled = true;
/** `/__test/own-model`: back to on, or a seeded off. */
export function setMockOwnModel(seed: { enabled: boolean }): void {
    mockOwnModelEnabled = seed.enabled;
}
// Prompt-cache opt-in: one stateful flag, off by default; `anthropic` follows the saved provider unless a test seeds it.
let mockPromptCacheEnabled = false;
let mockPromptCacheAnthropic: boolean | null = null;
/** `/__test/prompt-cache`: back to off and to following the saved provider, or a seeded state. */
export function setMockPromptCache(seed: { enabled: boolean; anthropic?: boolean }): void {
    mockPromptCacheEnabled = seed.enabled;
    mockPromptCacheAnthropic = seed.anthropic ?? null;
}
/** `/__test/service-model`: a managed (billing or support) override, or back to self-service. */
export function setMockServiceModel(seed: { override: boolean | null; managed: boolean }): void {
    mockServiceModelOverride = seed.override;
    mockServiceModelManaged = seed.managed;
}
function mockServiceModelControl() {
    if (mockServiceModelOverride === null) return "none";
    return mockServiceModelManaged ? "managed" : "self_service";
}
function mockServiceModelBody() {
    return {
        feature: "acr_service_model",
        enabled: mockServiceModelOverride ?? mockLlmDefault !== null,
        eligible: true,
        ineligible_reason: null,
        control: mockServiceModelControl(),
        override: mockServiceModelOverride,
        required_tier: "team",
        current_tier: "team",
    };
}

/** One row of the `/__test/admin-rows` control endpoint (CHAOS-9105). */
export type MockAdminRowSeed = {
    /** People of `GET /api/v1/people` (CHAOS-9117); empty or absent = the sample people. */
    people?: { person_id: string; display_name: string }[];
    teams?: { team_id: string; name: string }[];
    identities?: { canonical_id: string; display_name: string; team_ids?: string[] }[];
};

/**
 * Replaces the team and identity lists of the mock (process-global, as the other `/__test`
 * controls). A spec that lists rows with ids of a given shape sets them here and clears them
 * after: `{ teams: [], identities: [] }`.
 */
export function setMockAdminRows(seed: MockAdminRowSeed): void {
    MOCK_PEOPLE.splice(
        0,
        MOCK_PEOPLE.length,
        ...(seed.people ?? []).map((person) => ({
            person_id: person.person_id,
            display_name: person.display_name,
            identities: [{ provider: "github", handle: person.display_name.toLowerCase() }],
            active: true,
        })),
    );
    MOCK_TEAMS.splice(
        0,
        MOCK_TEAMS.length,
        ...(seed.teams ?? []).map((team): MockTeam => ({
            id: team.team_id,
            team_id: team.team_id,
            name: team.name,
            source: "github",
            description: null,
            repo_patterns: [],
            project_keys: [],
            extra_data: {},
            managed_fields: [],
            sync_policy: 0,
            flagged_changes: null,
            last_drift_sync_at: null,
            is_active: true,
            created_at: "2025-01-01T00:00:00Z",
            updated_at: "2025-01-01T00:00:00Z",
        })),
    );
    MOCK_IDENTITIES.splice(
        0,
        MOCK_IDENTITIES.length,
        ...(seed.identities ?? []).map((identity): MockIdentity => ({
            id: identity.canonical_id,
            canonical_id: identity.canonical_id,
            display_name: identity.display_name,
            email: null,
            provider_identities: {},
            team_ids: identity.team_ids ?? [],
            is_active: true,
            created_at: "2025-01-01T00:00:00Z",
            updated_at: "2025-01-01T00:00:00Z",
            provider: "github",
            external_id: `external-${identity.canonical_id}`,
            user_id: "e2e-user-1",
        })),
    );
}

/**
 * The id of a path segment as the backend reads it: percent-decoded once. The web sends the
 * segment as the router gave it (`jira%3A<uuid>`, `a%2Fb`); a value that is not valid
 * percent-encoding is compared as it is.
 */
function decodedPathId(raw: string | readonly string[] | undefined): string {
    const value = typeof raw === "string" ? raw : (raw?.[0] ?? "");
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

// ---- Customer Push (CHAOS-2690/2714) ----
// Vocabulary (field names, enum values, error shapes) mirrors the real ops
// backend exactly — verified directly against dev-health-ops's merged
// api/admin/routers/customer_push.py + schemas/customer_push.py, not the
// original design doc or brief sketches. See src/lib/admin/types.ts's
// "Customer Push" section for the corrections this reflects.

const MOCK_CUSTOMER_PUSH_SOURCES: MockCustomerPushSource[] = [
    {
        id: "cps-github-1",
        org_id: "org-e2e",
        system: "github",
        instance: "meridian/api",
        display_name: "Meridian API (GitHub)",
        mode: "customer_push",
        enabled: true,
        webhook_mode: "disabled",
        matched_integration_source_id: null,
        created_at: "2026-06-25T00:00:00.000Z",
        updated_at: "2026-06-25T00:00:00.000Z",
        warnings: [],
    },
];

const MOCK_CUSTOMER_PUSH_TOKENS: MockCustomerPushToken[] = [
    {
        id: "cpt-1",
        org_id: "org-e2e",
        source_id: "cps-github-1",
        name: "CI runner",
        token_prefix: "fcpush_abc1",
        scopes: ["schema:read", "ingest:write", "ingest:status"],
        expires_at: null,
        revoked_at: null,
        last_used_at: "2026-06-26T00:00:00.000Z",
        created_at: "2026-06-25T00:00:00.000Z",
    },
];

const MOCK_CUSTOMER_PUSH_BATCHES: MockCustomerPushBatchDetail[] = [
    {
        ingestion_id: "batch-completed-1",
        org_id: "org-e2e",
        source_system: "github",
        source_instance: "meridian/api",
        producer: "dev-hops-cli",
        producer_version: "0.12.0",
        attempts: 1,
        status: "completed",
        items_received: 500,
        items_accepted: 500,
        items_rejected: 0,
        created_at: "2026-06-26T00:01:00.000Z",
        completed_at: "2026-06-26T00:03:00.000Z",
        updated_at: "2026-06-26T00:03:00.000Z",
        schema_version: "external-ingest.v1",
        window_started_at: "2026-06-25T00:00:00.000Z",
        window_ended_at: "2026-06-26T00:00:00.000Z",
        record_counts: { "pull_request.v1": 300, "review.v1": 200 },
        error_summary: null,
        rejected_records: [],
        rejected_records_total: 0,
        rejected_records_limit: 50,
        rejected_records_offset: 0,
    },
    {
        ingestion_id: "batch-partial-1",
        org_id: "org-e2e",
        source_system: "github",
        source_instance: "meridian/api",
        producer: "github-actions",
        producer_version: "0.12.0",
        attempts: 1,
        status: "partial",
        items_received: 100,
        items_accepted: 92,
        items_rejected: 8,
        created_at: "2026-06-27T00:01:00.000Z",
        completed_at: "2026-06-27T00:02:30.000Z",
        updated_at: "2026-06-27T00:02:30.000Z",
        schema_version: "external-ingest.v1",
        window_started_at: "2026-06-26T00:00:00.000Z",
        window_ended_at: "2026-06-27T00:00:00.000Z",
        record_counts: { "pull_request.v1": 100 },
        error_summary: {
            total_rejected: 8,
            stored_rejections: 8,
            truncated: false,
            top_codes: [
                { code: "missing_external_id", count: 5 },
                { code: "unsupported_kind_for_system", count: 3 },
            ],
        },
        rejected_records: [
            {
                index: 12,
                kind: "pull_request.v1",
                external_id: "PR#88",
                code: "missing_external_id",
                path: "records[12].externalId",
                message: "externalId is required",
            },
            {
                index: 47,
                kind: "work_item.v1",
                external_id: null,
                code: "unsupported_kind_for_system",
                path: "records[47].kind",
                message: "work_item.v1 is not supported for source system github",
            },
        ],
        rejected_records_total: 8,
        rejected_records_limit: 50,
        rejected_records_offset: 0,
    },
    {
        ingestion_id: "batch-processing-1",
        org_id: "org-e2e",
        source_system: "github",
        source_instance: "meridian/api",
        producer: "relay-customer-owned",
        producer_version: "0.3.0",
        attempts: 1,
        status: "processing",
        items_received: 50,
        items_accepted: 0,
        items_rejected: 0,
        created_at: "2026-06-28T00:31:00.000Z",
        completed_at: null,
        updated_at: "2026-06-28T00:31:00.000Z",
        schema_version: "external-ingest.v1",
        window_started_at: "2026-06-28T00:00:00.000Z",
        window_ended_at: "2026-06-28T00:30:00.000Z",
        record_counts: null,
        error_summary: null,
        rejected_records: [],
        rejected_records_total: 0,
        rejected_records_limit: 50,
        rejected_records_offset: 0,
    },
];

/** Verified: api/admin/routers/customer_push.py `_resolve_ownership` 409. */
function customerPushOwnershipConflict(system: string, instance: string) {
    return HttpResponse.json(
        {
            detail: {
                code: "source_owned_by_fullchaos_sync",
                message:
                    `A managed ${system} sync source already owns '${instance}' in this ` +
                    "organization; disable it before enabling customer-push for the same instance.",
            },
        },
        { status: 409 },
    );
}

/** Verified: duplicate (org_id, system, instance) unique-constraint 409 (plain string detail). */
function customerPushDuplicateRegistration(system: string, instance: string) {
    return HttpResponse.json(
        {
            detail: `A source is already registered for system='${system}' instance='${instance}' in this organization`,
        },
        { status: 409 },
    );
}

const buildDeploymentFlameResponse = (deploymentId: string) => ({
    entity: {
        deployment_id: deploymentId,
        name: "release-2025.02",
        environment: "staging",
    },
    timeline: {
        start: "2025-02-01T10:00:00.000Z",
        end: "2025-02-01T10:45:00.000Z",
    },
    frames: [
        {
            id: "deploy-root",
            parent_id: null,
            label: "Deployment pipeline",
            start: "2025-02-01T10:00:00.000Z",
            end: "2025-02-01T10:45:00.000Z",
            state: "active",
            category: "planned",
        },
        {
            id: "build",
            parent_id: "deploy-root",
            label: "Build image",
            start: "2025-02-01T10:00:00.000Z",
            end: "2025-02-01T10:15:00.000Z",
            state: "ci",
            category: "planned",
        },
        {
            id: "rollout",
            parent_id: "deploy-root",
            label: "Rolling update",
            start: "2025-02-01T10:15:00.000Z",
            end: "2025-02-01T10:45:00.000Z",
            state: "active",
            category: "planned",
        },
    ],
});

// REST-shaped home payload. Served directly by the REST mock, and (through
// homeRestToGraphQL) as the GraphQL `home` document, so both transports render
// the same data.
function homeRestFixture() {
    return {
        freshness: {
            last_ingested_at: new Date().toISOString(),
            sources: { github: "ok" },
            coverage: { repos: 10, people: 5 },
        },
        deltas: [
            {
                metric: "cycle_time",
                label: "Cycle Time",
                unit: "hours",
                value: 48,
                delta_pct: -12,
            },
            {
                metric: "throughput",
                label: "Throughput",
                unit: "PRs/week",
                value: 15,
                delta_pct: 8,
            },
            {
                metric: "review_latency",
                label: "Review Latency",
                unit: "hours",
                value: 6,
                delta_pct: -5,
            },
            { metric: "churn", label: "Churn", unit: "%", value: 18, delta_pct: 3 },
            {
                metric: "deploy_freq",
                label: "Deploy Frequency",
                unit: "deploys",
                value: 42,
                delta_pct: 10,
            },
            // CHAOS-2163: pr_rework_ratio replaces legacy rework_ratio on the Investment/Quality rework card.
            // value is already a 0-100 percentage (ops emits value * 100).
            {
                metric: "pr_rework_ratio",
                label: "PR Rework Ratio",
                unit: "%",
                value: 18,
                delta_pct: -3,
            },
        ],
        summary: [{ text: "Team velocity appears stable over the past 14 days." }],
        tiles: {},
        constraint: {
            label: "WIP Saturation",
            metric: "wip_saturation",
            value: 0.6,
            threshold: 0.8,
            status: "ok",
        },
        events: [],
        health_state: {
            status: "at_risk",
            headline: "Review latency is the limiting factor this week",
            summary: "Reviews are taking longer and slowing delivery across the payments repos.",
        },
        signals: [
            {
                id: "sig-review-latency",
                title: "Review latency is climbing",
                metric: "review_latency",
                current_value: "2.4d",
                prior_value: "1.6d",
                delta: "+50%",
                direction: "up",
                severity: "high",
                confidence: "medium",
                affected_scope: "3 repos · payments",
                evidence_count: 7,
                why_it_matters: "Longer reviews delay delivery and frustrate contributors.",
                recommended_action: "Rebalance reviewers on the payments repos.",
                evidence_ref: "/api/v1/explain?metric=review_latency",
                category: "delivery",
            },
            {
                id: "sig-throughput",
                title: "Throughput is recovering",
                metric: "throughput",
                current_value: "15 PRs/wk",
                prior_value: "13 PRs/wk",
                delta: "+8%",
                direction: "up",
                severity: "low",
                confidence: "medium",
                affected_scope: "org-wide",
                evidence_count: 4,
                why_it_matters: "Delivery pace is trending back toward baseline.",
                recommended_action: "Maintain current WIP limits.",
                evidence_ref: "/api/v1/explain?metric=throughput",
                category: "delivery",
            },
        ],
        limiting_factor: {
            claim: "Review latency appears to be the limiting factor.",
            why_it_matters: "It is the largest current drag on delivery flow this window.",
            recommended_action: "Rebalance reviewers and set a review SLA on the payments repos.",
            confidence: "medium",
            evidence_ref: "/api/v1/explain?metric=review_latency",
        },
        data_confidence: {
            level: "medium",
            coverage_pct: 72,
            connected_sources: ["GitHub"],
            missing_sources: ["CI", "Incidents"],
            caveats: ["Some repos lack linked issues."],
        },
        // Mirrors HomeScopeDataConfidence in the registered Ops Home document:
        // it describes the selected scope and stays distinct from org-wide
        // data_confidence above.
        scope_data_confidence: {
            level: "medium",
            coverage_pct: 50,
            last_ingested_at: new Date().toISOString(),
            caveats: ["Repository coverage appears partial for the selected scope and window."],
        },
        // CHAOS-2163: allocation_pct is already 0-100 (ops computes allocation/total*100.0).
        // Themes are canonical keys from investment_taxonomy.py.
        rework_theme_allocation: [
            {
                theme: "feature_delivery",
                label: "Feature Delivery",
                allocation: 120,
                allocation_pct: 40,
                prs_merged: 120,
                churn_loc: 45000,
            },
            {
                theme: "maintenance",
                label: "Maintenance / Tech Debt",
                allocation: 75,
                allocation_pct: 25,
                prs_merged: 75,
                churn_loc: 28000,
            },
            {
                theme: "quality",
                label: "Quality / Reliability",
                allocation: 60,
                allocation_pct: 20,
                prs_merged: 60,
                churn_loc: 22000,
            },
            {
                theme: "operational",
                label: "Operational / Support",
                allocation: 30,
                allocation_pct: 10,
                prs_merged: 30,
                churn_loc: 11000,
            },
            {
                theme: "risk",
                label: "Risk / Security",
                allocation: 15,
                allocation_pct: 5,
                prs_merged: 15,
                churn_loc: 5500,
            },
        ],
    };
}

type HomeRestFixture = ReturnType<typeof homeRestFixture>;

// Inverse of toHomeResponse (src/lib/graphql/homeFetchers.ts): REST shape ->
// GraphQL `home` shape, so the GraphQL mock cannot drift from the REST one.
// Metrics the backend does not narrow by repository (the served `repoFilterApplied` is false).
const MOCK_REPO_UNSCOPED = new Set(["cycle_time", "throughput", "wip_saturation", "blocked_work"]);

// MOCK_HOME_REPO_LINK=1 (picture runs, with a repository named): the four repository-scoped
// work-item metrics serve one link state each, as the backend does (CHAOS-9094).
const MOCK_REPO_LINK_STATES: Record<string, string> = {
    cycle_time: "linked",
    throughput: "no_links",
    wip_saturation: "timed_out",
    blocked_work: "too_large",
};

function mockRepoLink(metric: string, repoNamed: boolean) {
    const state =
        repoNamed && process.env.MOCK_HOME_REPO_LINK ? MOCK_REPO_LINK_STATES[metric] : undefined;
    if (!state) return {};
    const linked = state === "linked";
    return {
        ...(linked ? {} : { hasData: false, value: 0 }),
        repoLinkState: state,
        repoLinkBasis: linked ? { native: 56, explicitText: 7, heuristic: 32 } : null,
        repoLinkMultiRepoItems: linked ? 22 : null,
        repoLinkCoverage: { linkedItems: 6527, itemsInWindow: 10593 },
    };
}

// MOCK_HOME_CFR_EVIDENCE=<status|both|unknown> (picture runs): serve a change failure rate row with
// the evidence the backend serves for it (CHAOS-9630).
function mockChangeFailureEvidence(kind: string) {
    const evidence =
        kind === "unknown"
            ? {
                  basis: null,
                  deployments: 12,
                  deploymentsWithStatus: 0,
                  coverage: 0,
                  unknownReason: "deployments_without_outcome",
              }
            : kind === "both"
              ? {
                    basis: "both",
                    deployments: 40,
                    deploymentsWithStatus: 40,
                    coverage: 1,
                    unknownReason: null,
                }
              : {
                    basis: "status",
                    deployments: 40,
                    deploymentsWithStatus: 30,
                    coverage: 0.75,
                    unknownReason: null,
                };
    return {
        ...(kind === "unknown"
            ? { hasData: false, value: 0, rateState: "unknown_no_incident_evidence" }
            : { rateState: "measured" }),
        changeFailureEvidence: evidence,
    };
}

function homeRestToGraphQL(rest: HomeRestFixture, repoNamed = false) {
    // MOCK_HOME_RISK_COVERAGE (picture runs only): add one compounding-risk signal with this coverage.
    const riskCoverage = Number(process.env.MOCK_HOME_RISK_COVERAGE ?? "");
    const riskSignals =
        process.env.MOCK_HOME_RISK_COVERAGE && Number.isFinite(riskCoverage)
            ? [
                  {
                      id: "risk-mock",
                      title: "Compounding risk appears elevated",
                      metric: "compounding_risk",
                      current_value: "0.52",
                      prior_value: null,
                      delta: null,
                      direction: "flat",
                      severity: "medium",
                      confidence: "medium",
                      affected_scope: "meridian/web-app",
                      evidence_count: 1,
                      why_it_matters: "Several inputs point the same way.",
                      recommended_action: "Review the inputs.",
                      evidence_ref: null,
                      category: "risk",
                      coverage: riskCoverage,
                  },
              ]
            : [];
    // Picture runs: one ranked row per link state and one rework row with a coverage note.
    const linkSignals =
        repoNamed && process.env.MOCK_HOME_REPO_LINK
            ? ["cycle_time", "pr_rework_ratio"].map((metric) => ({
                  id: `metric:${metric}`,
                  title: `${metric === "cycle_time" ? "Cycle Time" : "PR Rework Ratio"} appears up`,
                  metric,
                  current_value: "3 days",
                  prior_value: "2 days",
                  delta: "+50%",
                  direction: "up",
                  severity: "low",
                  confidence: "medium",
                  affected_scope: "meridian/web-app",
                  evidence_count: 1,
                  why_it_matters: "Mock row.",
                  recommended_action: "Review.",
                  evidence_ref: null,
                  category: "delivery",
              }))
            : [];
    return {
        freshness: {
            lastIngestedAt: rest.freshness.last_ingested_at,
            latestSuccessfulSyncAt: rest.freshness.last_ingested_at,
            sources: Object.entries(rest.freshness.sources).map(([provider, status]) => ({
                provider,
                status,
            })),
            coverage: null,
        },
        deltas: [
            ...rest.deltas,
            // Picture runs: the four repository-scoped metrics always have a row to carry a state.
            ...(repoNamed && process.env.MOCK_HOME_REPO_LINK
                ? Object.keys(MOCK_REPO_LINK_STATES)
                      .filter((m) => !rest.deltas.some((d) => d.metric === m))
                      .map((m) => ({
                          metric: m,
                          label: m === "wip_saturation" ? "WIP Saturation" : "Blocked Work",
                          value: 4,
                          unit: m === "wip_saturation" ? "items" : "hours",
                          delta_pct: 0,
                      }))
                : []),
            ...(process.env.MOCK_HOME_CFR_EVIDENCE &&
            !rest.deltas.some((d) => d.metric === "change_failure_rate")
                ? [
                      {
                          metric: "change_failure_rate",
                          label: "Change Failure Rate",
                          value: 25,
                          unit: "%",
                          delta_pct: 0,
                      },
                  ]
                : []),
            ...(repoNamed && process.env.MOCK_HOME_REPO_LINK
                ? [
                      {
                          metric: "pr_rework_ratio",
                          label: "PR Rework Ratio",
                          value: 20,
                          unit: "%",
                          delta_pct: 0,
                      },
                  ]
                : []),
        ].map((d) => ({
            metric: d.metric,
            label: d.label,
            value: d.value,
            unit: d.unit,
            deltaPct: d.delta_pct,
            repoFilterApplied:
                repoNamed && !(process.env.MOCK_HOME_REPO_LINK && MOCK_REPO_LINK_STATES[d.metric])
                    ? !MOCK_REPO_UNSCOPED.has(d.metric)
                    : repoNamed
                      ? true
                      : null,
            spark: [] as { ts: string; value: number | null }[],
            ...mockRepoLink(d.metric, repoNamed),
            ...(d.metric === "change_failure_rate" && process.env.MOCK_HOME_CFR_EVIDENCE
                ? mockChangeFailureEvidence(process.env.MOCK_HOME_CFR_EVIDENCE)
                : {}),
            ...(d.metric === "pr_rework_ratio" && repoNamed && process.env.MOCK_HOME_REPO_LINK
                ? { rateState: "measured", rateCoverage: 0.07 }
                : {}),
        })),
        reworkThemeAllocation: rest.rework_theme_allocation.map((r) => ({
            theme: r.theme,
            label: r.label,
            allocation: r.allocation,
            allocationPct: r.allocation_pct,
            prsMerged: r.prs_merged,
            churnLoc: r.churn_loc,
        })),
        summary: rest.summary.map((x, i) => ({
            id: `summary-${i}`,
            text: x.text,
            evidenceLink: "",
        })),
        tiles: [] as { key: string; value: { title: string; subtitle: string; link: string } }[],
        constraint: {
            title: rest.constraint.label,
            claim: rest.constraint.label,
            evidence: [] as { label: string; link: string }[],
            experiments: [] as string[],
        },
        events: [] as { ts: string; type: string; text: string; link: string }[],
        healthState: { ...rest.health_state, asOf: null },
        signals: [...rest.signals, ...riskSignals, ...linkSignals].map((sg) => ({
            coverage: (sg as { coverage?: number }).coverage ?? null,
            repoFilterApplied:
                sg.metric === "compounding_risk"
                    ? null
                    : repoNamed
                      ? process.env.MOCK_HOME_REPO_LINK && MOCK_REPO_LINK_STATES[sg.metric]
                          ? true
                          : !MOCK_REPO_UNSCOPED.has(sg.metric)
                      : null,
            id: sg.id,
            title: sg.title,
            metric: sg.metric,
            currentValue: sg.current_value,
            priorValue: sg.prior_value,
            delta: sg.delta,
            direction: sg.direction,
            severity: sg.severity,
            confidence: sg.confidence,
            affectedScope: sg.affected_scope,
            evidenceCount: sg.evidence_count,
            whyItMatters: sg.why_it_matters,
            recommendedAction: sg.recommended_action,
            evidenceRef: sg.evidence_ref,
            category: sg.category,
            scopeEntity: null,
        })),
        limitingFactor: {
            claim: rest.limiting_factor.claim,
            whyItMatters: rest.limiting_factor.why_it_matters,
            recommendedAction: rest.limiting_factor.recommended_action,
            confidence: rest.limiting_factor.confidence,
            evidenceRef: rest.limiting_factor.evidence_ref,
        },
        dataConfidence: {
            level: rest.data_confidence.level,
            coveragePct: rest.data_confidence.coverage_pct,
            connectedSources: rest.data_confidence.connected_sources,
            missingSources: rest.data_confidence.missing_sources,
            caveats: rest.data_confidence.caveats,
        },
        scopeDataConfidence: {
            level: rest.scope_data_confidence.level,
            coveragePct: rest.scope_data_confidence.coverage_pct,
            lastIngestedAt: rest.scope_data_confidence.last_ingested_at,
            caveats: rest.scope_data_confidence.caveats,
        },
    };
}

// ---------------------------------------------------------------------------
// GraphQL dispatcher
//
// urql sends GraphQL queries as POST with a JSON body in most setups, but
// some @urql/next code paths (and any future preferGetMethod usage) emit
// GET with `query`, `variables`, and `operationName` URL params. Both
// methods route through the same dispatcher so MSW can serve them without
// duplicating the if/else chain.
// ---------------------------------------------------------------------------

function dispatchGraphQL(query: string, variables: Record<string, unknown>): Response {
    const vars = variables as {
        orgId?: string;
        dateRange?: { startDate?: string; endDate?: string };
        scope?: AIScopeVars | null;
        dimension?: { dimension?: string } | string;
    };

    // Data Confidence overview (CHAOS-11938 e2e): the three reads of `/data-health`, in the served
    // shape. Without them the overview had no mock and the page could not render.
    if (query.includes("GetConnectorsDataHealth")) {
        return HttpResponse.json({
            data: {
                dataHealth: {
                    connectors: [
                        {
                            provider: "github",
                            scope: "full-chaos",
                            lastSyncAt: "2026-10-30T12:00:00Z",
                            rowsIngested: 1200,
                            lastFailure: null,
                        },
                    ],
                },
            },
        });
    }
    if (query.includes("DataHealthIdentity")) {
        return HttpResponse.json({
            data: {
                dataHealth: {
                    identityMapping: {
                        unmappedCount: 0,
                        unmappedIdentities: [],
                        suggestedAliases: [],
                    },
                },
            },
        });
    }
    if (query.includes("GetMappingCoverageHealth")) {
        return HttpResponse.json({
            data: {
                dataHealth: {
                    mappingCoverage: {
                        deployments: { totalRepos: 2, coveredRepos: 1, coveragePct: 50 },
                        workItems: { totalRepos: 2, coveredRepos: 2, coveragePct: 100 },
                    },
                },
            },
        });
    }

    // Platform product telemetry (CHAOS-8968): the prod shape. Two days with rows
    // inside a 30-day window, one org without a served name, empty event kinds.
    if (query.includes("ProductTelemetryPlatformDashboard")) {
        return HttpResponse.json({
            data: {
                productTelemetryPlatformDashboard: {
                    totals: { activeOrgs: 2, anonymousUsers: 2, sessions: 1, events: 52 },
                    dailyActiveUsers: [
                        { day: "2026-10-01", activeAnonymousUsers: 2 },
                        { day: "2026-10-02", activeAnonymousUsers: 1 },
                    ],
                    topRoutes: [
                        { routePattern: "/dashboard", events: 4, sessions: 1, anonymousUsers: 2 },
                        { routePattern: "/diagnose", events: 3, sessions: 1, anonymousUsers: 1 },
                    ],
                    featureViews: [],
                    filterChanges: [],
                    chartInteractions: [],
                    clientErrors: [],
                    sessionSummary: {
                        p50DurationMs: 2057200,
                        p75DurationMs: 7448700,
                        p90DurationMs: 9970400,
                        p95DurationMs: 10489400,
                        avgPagesViewed: 6.4,
                        avgInteractions: 0,
                    },
                    topOrgs: [
                        {
                            orgId: "org-full-chaos",
                            orgName: "Full Chaos",
                            orgSlug: "full-chaos",
                            orgIdHash: "hash-full-chaos-0123456789",
                            events: 46,
                            sessions: 1,
                            anonymousUsers: 1,
                        },
                        {
                            orgIdHash: "hash-unnamed-0123456789abcdef",
                            events: 6,
                            sessions: 1,
                            anonymousUsers: 1,
                        },
                    ],
                },
            },
        });
    }

    // Work-UNIT team attribution (CHAOS-2608 / CS7). Render-only: one row per
    // unit (the backend already collapsed member items to the owning team).
    // Keyed by workUnitId — the SAME ids as workUnitInvestmentsSample — so the
    // badge actually renders (the original bug keyed by work_item_id, a disjoint
    // id space, so the lookup always missed). Includes a manual_fallback row so
    // the distinct low-confidence badge is exercised.
    if (query.includes("WorkUnitTeamAttributions")) {
        const attrVars = variables as {
            workUnitIds?: string[] | null;
            teamId?: string | null;
        };
        const rows = [
            {
                workUnitId: "wu-41c2a",
                teamId: "team-platform",
                teamName: "Platform",
                source: "NATIVE_TEAM",
                confidence: "HIGH",
                isPrimary: true,
                memberCount: 4,
                evidence: "4 member work item(s) attributed to Platform via native_team",
            },
            {
                workUnitId: "wu-53a17",
                teamId: "team-payments",
                teamName: "Payments",
                source: "REPO_OWNERSHIP",
                confidence: "MEDIUM",
                isPrimary: true,
                memberCount: 2,
                evidence: "2 member work item(s) attributed to Payments via repo_ownership",
            },
            {
                workUnitId: "wu-7ed90",
                teamId: "team-platform",
                teamName: "Platform",
                source: "MANUAL_FALLBACK",
                confidence: "MANUAL",
                isPrimary: true,
                memberCount: 1,
                evidence: "1 member work item(s) attributed to Platform via manual_fallback",
            },
        ];
        // Mirror the backend's filtering so a test can assert the client queries
        // by work_unit_id: only return rows whose workUnitId was requested (the
        // old bug passed work_item_ids, which match nothing here). teamId narrows
        // to one team's units when supplied.
        const requested = attrVars.workUnitIds ?? null;
        const filtered = rows
            .filter((r) => requested === null || requested.includes(r.workUnitId))
            .filter((r) => !attrVars.teamId || r.teamId === attrVars.teamId);
        return HttpResponse.json({
            data: { workUnitTeamAttributions: filtered },
        });
    }

    if (query.includes("query Home(")) {
        const homeFilters = (variables as { filters?: { what?: { repos?: string[] } } }).filters;
        const repoNamed = (homeFilters?.what?.repos?.length ?? 0) > 0;
        return HttpResponse.json({
            data: { home: homeRestToGraphQL(homeRestFixture(), repoNamed) },
        });
    }

    if (query.includes("query Hotspots(")) {
        return HttpResponse.json({
            data: {
                hotspots: {
                    rows: [],
                    repos: [
                        {
                            repoId: "repo-ops",
                            repoName: "full-chaos/dev-health-ops",
                            topFilePath: "internal/queryapi/server/query_route.go",
                            topRiskScore: 3.42,
                            evidenceUrl: "/code?file=internal/queryapi/server/query_route.go",
                        },
                    ],
                },
            },
        });
    }

    if (query.includes("BusFactor")) {
        return HttpResponse.json({
            data: {
                busFactor: {
                    orgId: vars.orgId ?? "org-e2e",
                    scope: { repoId: null, teamId: null },
                    value: 1,
                    evidenceSampleCount: 3773,
                    topMaintainers: [
                        {
                            author: "chrisgeo@users.noreply.github.com",
                            sharePercent: 98.8,
                        },
                        {
                            author: "49699333+dependabot[bot]@users.noreply.github.com",
                            sharePercent: 1.2,
                        },
                    ],
                    repos: [
                        {
                            repoId: "repo-ops",
                            repoName: "full-chaos/dev-health-ops",
                            value: 1,
                            evidenceSampleCount: 1947,
                            topMaintainers: [
                                {
                                    author: "chrisgeo@users.noreply.github.com",
                                    sharePercent: 99.9,
                                },
                            ],
                        },
                    ],
                },
            },
        });
    }

    // Investment breakdown query (analytics).
    if (query.includes("InvestmentBreakdown") || query.includes("analytics")) {
        // MOCK_SIZING_COVERAGE (picture runs only): "0.92", "0.12" or "null" adds an ISSUE_SIZE flow.
        const sizingEnv = process.env.MOCK_SIZING_COVERAGE;
        const sizingFlow =
            sizingEnv !== undefined && query.includes("sankey")
                ? {
                      nodes: [
                          { id: "t1", label: "Platform", dimension: "TEAM", value: 40 },
                          { id: "t2", label: "Growth", dimension: "TEAM", value: 25 },
                          { id: "c1", label: "Feature Delivery", dimension: "THEME", value: 45 },
                          { id: "c2", label: "Maintenance", dimension: "THEME", value: 20 },
                          { id: "r1", label: "web-app", dimension: "REPO", value: 65 },
                      ],
                      edges: [
                          { source: "t1", target: "c1", value: 30 },
                          { source: "t1", target: "c2", value: 10 },
                          { source: "t2", target: "c1", value: 15 },
                          { source: "t2", target: "c2", value: 10 },
                          { source: "c1", target: "r1", value: 45 },
                          { source: "c2", target: "r1", value: 20 },
                      ],
                      coverage: {
                          teamCoverage: 0.88,
                          repoCoverage: 0.95,
                          sizingCoverage: sizingEnv === "null" ? null : Number(sizingEnv),
                          unsizedUnitCount:
                              sizingEnv === "null"
                                  ? null
                                  : Math.round((1 - Number(sizingEnv)) * 100),
                      },
                      unit: "ISSUE_SIZE",
                  }
                : undefined;
        return HttpResponse.json({
            data: {
                analytics: {
                    ...(sizingFlow && { sankey: sizingFlow }),
                    breakdowns: [
                        {
                            dimension: "THEME",
                            measure: "COUNT",
                            items: Object.entries(investmentMixSample.theme_distribution).map(
                                ([key, value]) => ({
                                    key,
                                    value,
                                }),
                            ),
                        },
                        {
                            dimension: "SUBCATEGORY",
                            measure: "COUNT",
                            items: Object.entries(investmentMixSample.subcategory_distribution).map(
                                ([key, value]) => ({ key, value }),
                            ),
                        },
                    ],
                },
            },
        });
    }

    // Work graph edges.
    if (query.includes("workGraphEdges") || query.includes("WorkGraphEdges")) {
        return HttpResponse.json({
            data: {
                workGraphEdges: {
                    edges: [
                        {
                            edgeId: "e1",
                            sourceType: "ISSUE",
                            sourceId: "PROJ-101",
                            targetType: "PR",
                            targetId: "PR-201",
                            edgeType: "FIXES",
                            provenance: "NATIVE",
                            confidence: 1.0,
                            evidence: "Fixes #101",
                        },
                        {
                            edgeId: "e2",
                            sourceType: "ISSUE",
                            sourceId: "PROJ-102",
                            targetType: "ISSUE",
                            targetId: "PROJ-101",
                            edgeType: "BLOCKS",
                            provenance: "EXPLICIT_TEXT",
                            confidence: 0.9,
                            evidence: "is blocked by PROJ-102",
                        },
                        {
                            edgeId: "e3",
                            sourceType: "PR",
                            sourceId: "PR-201",
                            targetType: "COMMIT",
                            targetId: "abc123",
                            edgeType: "CONTAINS",
                            provenance: "NATIVE",
                            confidence: 1.0,
                            evidence: "",
                        },
                        {
                            edgeId: "e4",
                            sourceType: "COMMIT",
                            sourceId: "abc123",
                            targetType: "FILE",
                            targetId: "src/api/handler.ts",
                            edgeType: "TOUCHES",
                            provenance: "NATIVE",
                            confidence: 1.0,
                            evidence: "",
                        },
                        {
                            edgeId: "e5",
                            sourceType: "ISSUE",
                            sourceId: "PROJ-103",
                            targetType: "ISSUE",
                            targetId: "PROJ-101",
                            edgeType: "RELATES",
                            provenance: "HEURISTIC",
                            confidence: 0.7,
                            evidence: "similar labels",
                        },
                        {
                            edgeId: "e6",
                            sourceType: "ISSUE",
                            sourceId: "PROJ-104",
                            targetType: "PR",
                            targetId: "PR-202",
                            edgeType: "IMPLEMENTS",
                            provenance: "EXPLICIT_TEXT",
                            confidence: 0.95,
                            evidence: "Implements PROJ-104",
                        },
                    ],
                    totalCount: 6,
                    pageInfo: {
                        hasNextPage: false,
                        hasPreviousPage: false,
                        startCursor: null,
                        endCursor: null,
                    },
                },
            },
        });
    }

    // Work graph inflow/outflow aggregate (CHAOS-2442). The Inflow/Outflow tab
    // now calls workGraphFlow instead of deriving from the capped edge page, so
    // the mock must serve it directly. nodeType values are UPPERCASE enum names.
    if (query.includes("workGraphFlow") || query.includes("WorkGraphFlow")) {
        return HttpResponse.json({
            data: {
                workGraphFlow: {
                    rows: [
                        { nodeType: "ISSUE", inflow: 18, outflow: 42 },
                        { nodeType: "PR", inflow: 37, outflow: 21 },
                        { nodeType: "COMMIT", inflow: 24, outflow: 15 },
                        { nodeType: "FILE", inflow: 31, outflow: 4 },
                    ],
                    degradedReason: null,
                },
            },
        });
    }

    // Work graph artifact ranking aggregate (CHAOS-2442). The Artifacts tab now
    // calls workGraphArtifacts (server-side node-degree ranking) instead of
    // deriving degree from the capped edge page.
    if (query.includes("workGraphArtifacts") || query.includes("WorkGraphArtifacts")) {
        return HttpResponse.json({
            data: {
                workGraphArtifacts: {
                    rows: [
                        {
                            nodeType: "ISSUE",
                            nodeId: "PROJ-101",
                            displayName: "PROJ-101: Launch onboarding",
                            degree: 7,
                            evidence: "Fixes #101",
                        },
                        {
                            nodeType: "PR",
                            nodeId: "PR-201",
                            displayName: "github:pr:#201",
                            degree: 5,
                            evidence: "Merged after review",
                        },
                        {
                            nodeType: "COMMIT",
                            nodeId: "abc123",
                            displayName: null,
                            degree: 3,
                            evidence: null,
                        },
                    ],
                    degradedReason: null,
                },
            },
        });
    }

    // Capacity forecast.
    if (query.includes("capacityForecast") || query.includes("CapacityForecast")) {
        return HttpResponse.json({
            data: { capacityForecast: sampleCapacityForecast },
        });
    }

    if (query.includes("OperatingReview") || query.includes("operatingReview")) {
        return HttpResponse.json({
            data: {
                operatingReview: operatingReviewResponse(
                    vars.orgId ?? "org-e2e",
                    (
                        variables as {
                            input?: { teamId?: string | null; weekStart?: string };
                        }
                    ).input,
                ),
            },
        });
    }

    // Investment flow.
    if (query.includes("investmentFlow")) {
        return HttpResponse.json({
            data: {
                investmentFlow: {
                    nodes: sankeyInvestmentNodes.map((n, i) => ({
                        id: `n${i}`,
                        label: n.name,
                        dimension: n.group,
                        value: 10,
                    })),
                    edges: sankeyInvestmentLinks.map((l, i) => ({
                        id: `e${i}`,
                        source: `n${sankeyInvestmentNodes.findIndex((n) => n.name === l.source)}`,
                        target: `n${sankeyInvestmentNodes.findIndex((n) => n.name === l.target)}`,
                        value: l.value,
                    })),
                },
            },
        });
    }

    // Compounding Risk (CHAOS-1642).
    if (query.includes("compoundingRisk") || query.includes("CompoundingRisk")) {
        const orgId = vars.orgId ?? "org-e2e";
        const breakout =
            (variables as { filter?: { breakout?: string } }).filter?.breakout ?? "REPO";
        const weights = {
            churn: 0.3,
            complexity: 0.3,
            ownership: 0.2,
            review: 0.2,
        };
        const thresholds = { elevated: 0.4, high: 0.65 };

        // CHAOS-1750 test hook
        if (orgId === "null-scores-org") {
            return HttpResponse.json({
                data: {
                    compoundingRisk: {
                        orgId,
                        breakout,
                        rows: [
                            {
                                day: "2026-05-20",
                                scope: breakout,
                                scopeId: "scope-1",
                                scopeLabel: "meridian/data-pipeline",
                                score: null,
                                severity: "UNKNOWN",
                                components: {
                                    churnNorm: null,
                                    complexityNorm: null,
                                    ownershipNorm: null,
                                    reviewNorm: null,
                                    reworkChurn: null,
                                    complexityDelta: null,
                                    busFactor: null,
                                    ownershipGini: null,
                                    singleOwnerRatio: null,
                                    reviewLatencyP90h: null,
                                },
                                weights,
                                thresholds,
                                computedAt: "2026-05-21T12:00:00Z",
                            },
                        ],
                        trend: [],
                        generatedAt: "2026-05-21T12:00:00Z",
                    },
                },
            });
        }

        const baseComponents = {
            churnNorm: 0.78,
            complexityNorm: 0.62,
            ownershipNorm: 0.55,
            reviewNorm: 0.48,
            reworkChurn: 0.21,
            complexityDelta: 0.13,
            busFactor: 3,
            ownershipGini: 0.58,
            singleOwnerRatio: 0.55,
            reviewLatencyP90h: 38,
        };
        const repoRows = [
            {
                day: "2026-05-20",
                scope: "REPO",
                scopeId: "repo-a",
                scopeLabel: "meridian/core-api",
                score: 0.71,
                coverage: 0.6,
                severity: "HIGH",
                components: baseComponents,
                weights,
                thresholds,
                computedAt: "2026-05-21T12:00:00Z",
            },
            {
                day: "2026-05-20",
                scope: "REPO",
                scopeId: "repo-b",
                scopeLabel: "meridian/web-app",
                score: 0.42,
                coverage: 1,
                severity: "ELEVATED",
                components: {
                    ...baseComponents,
                    churnNorm: 0.4,
                    complexityNorm: 0.4,
                    ownershipNorm: 0.4,
                    reviewNorm: 0.45,
                },
                weights,
                thresholds,
                computedAt: "2026-05-21T12:00:00Z",
            },
            {
                day: "2026-05-20",
                scope: "REPO",
                scopeId: "repo-c",
                scopeLabel: "meridian/infra",
                score: 0.25,
                severity: "LOW",
                components: {
                    ...baseComponents,
                    churnNorm: 0.2,
                    complexityNorm: 0.2,
                    ownershipNorm: 0.3,
                    reviewNorm: 0.25,
                },
                weights,
                thresholds,
                computedAt: "2026-05-21T12:00:00Z",
            },
        ];
        const teamRows = [
            {
                day: "2026-05-20",
                scope: "TEAM",
                scopeId: "team-platform",
                scopeLabel: "Platform",
                score: 0.56,
                severity: "ELEVATED",
                components: baseComponents,
                weights,
                thresholds,
                computedAt: "2026-05-21T12:00:00Z",
            },
        ];
        return HttpResponse.json({
            data: {
                compoundingRisk: {
                    orgId,
                    breakout,
                    rows: breakout === "TEAM" ? teamRows : repoRows,
                    trend: [
                        { day: "2026-05-15", score: 0.62, severity: "ELEVATED" },
                        { day: "2026-05-16", score: 0.66, severity: "HIGH" },
                        { day: "2026-05-17", score: 0.68, severity: "HIGH" },
                        { day: "2026-05-18", score: 0.7, severity: "HIGH" },
                        { day: "2026-05-19", score: 0.7, severity: "HIGH" },
                        { day: "2026-05-20", score: 0.71, severity: "HIGH" },
                    ],
                    generatedAt: "2026-05-21T12:00:00Z",
                },
            },
        });
    }

    // ---- AI Workflow Intelligence (CHAOS-1588) ----
    const orgId = vars.orgId ?? "org-e2e";
    const startDate = vars.dateRange?.startDate ?? "2026-04-20";
    const endDate = vars.dateRange?.endDate ?? "2026-05-19";
    const aiMode = resolveAIMode(vars.scope ?? null);

    if (query.includes("AIImpactSummary")) {
        return HttpResponse.json({
            data: {
                aiImpactSummary: aiImpactSummaryResponse(orgId, startDate, endDate, aiMode),
            },
        });
    }
    if (query.includes("AIReviewLoad")) {
        return HttpResponse.json({
            data: {
                aiReviewLoad: aiReviewLoadResponse(orgId, startDate, endDate, aiMode),
                aiComparison: aiComparisonResponse(orgId, startDate, endDate, aiMode),
            },
        });
    }
    if (query.includes("AIRiskBreakdown")) {
        return HttpResponse.json({
            data: {
                aiRiskBreakdown: aiRiskBreakdownResponse(orgId, startDate, endDate, aiMode),
                aiComparison: aiComparisonResponse(orgId, startDate, endDate, aiMode),
            },
        });
    }
    if (query.includes("AIComparison")) {
        return HttpResponse.json({
            data: {
                aiComparison: aiComparisonResponse(orgId, startDate, endDate, aiMode),
            },
        });
    }
    if (query.includes("AIOpportunities")) {
        return HttpResponse.json({
            data: { aiOpportunities: aiOpportunitiesResponse(orgId, aiMode) },
        });
    }
    if (query.includes("AIGovernanceSummary")) {
        return HttpResponse.json({
            data: {
                aiGovernanceSummary: aiGovernanceSummaryResponse(orgId, startDate, endDate, aiMode),
            },
        });
    }
    if (query.includes("AIAttributedPrs")) {
        const limit = typeof variables.limit === "number" ? variables.limit : 50;
        const offset = typeof variables.offset === "number" ? variables.offset : 0;
        return HttpResponse.json({
            data: {
                aiAttributedPrs: aiAttributedPrsResponse(
                    orgId,
                    startDate,
                    endDate,
                    aiMode,
                    limit,
                    offset,
                    vars.scope ?? null,
                ),
            },
        });
    }
    if (query.includes("AIAttributionOverview")) {
        const limit = typeof variables.limit === "number" ? variables.limit : 50;
        const offset = typeof variables.offset === "number" ? variables.offset : 0;
        return HttpResponse.json({
            data: {
                aiAttributionOverview: aiAttributionOverviewResponse(
                    orgId,
                    startDate,
                    endDate,
                    aiMode,
                    limit,
                    offset,
                ),
            },
        });
    }
    if (query.includes("AIWorkflowDrilldown")) {
        const rootType = (variables.rootType as string | undefined) ?? "PR";
        const rootId = (variables.rootId as string | undefined) ?? "PR-201";
        const issueId = rootType === "ISSUE" ? rootId : "PROJ-101";
        const prId = rootType === "PR" ? rootId : "PR-201";
        return HttpResponse.json({
            data: {
                aiWorkflowDrilldown: {
                    orgId,
                    rootType,
                    rootId,
                    partial: false,
                    dataAvailable: true,
                    nodes: [
                        { nodeType: "ISSUE", nodeId: issueId },
                        { nodeType: "PR", nodeId: prId },
                        { nodeType: "REVIEW_OUTCOME", nodeId: "review-approved" },
                        { nodeType: "COMMIT", nodeId: "abc123" },
                        { nodeType: "DEPLOYMENT", nodeId: "deploy-123" },
                        { nodeType: "INCIDENT", nodeId: "inc-42" },
                    ],
                    edges: [
                        {
                            edgeId: "demo-issue-pr",
                            sourceType: "issue",
                            sourceId: issueId,
                            targetType: "pr",
                            targetId: prId,
                            edgeType: "FIXES",
                            confidence: 1,
                            source: "msw",
                            evidence: `Fixes ${issueId}`,
                            provider: "github",
                            repoId: "repo:web-app",
                        },
                        {
                            edgeId: "demo-pr-review",
                            sourceType: "pr",
                            sourceId: prId,
                            targetType: "review_outcome",
                            targetId: "review-approved",
                            edgeType: "HAS_REVIEW_OUTCOME",
                            confidence: 0.96,
                            source: "msw",
                            evidence: "Approved after accessibility copy updates.",
                            provider: "github",
                            repoId: "repo:web-app",
                        },
                        {
                            edgeId: "demo-pr-commit",
                            sourceType: "pr",
                            sourceId: prId,
                            targetType: "commit",
                            targetId: "abc123",
                            edgeType: "CONTAINS",
                            confidence: 1,
                            source: "msw",
                            evidence: "Merge commit abc123",
                            provider: "github",
                            repoId: "repo:web-app",
                        },
                        {
                            edgeId: "demo-pr-deploy",
                            sourceType: "pr",
                            sourceId: prId,
                            targetType: "deployment",
                            targetId: "deploy-123",
                            edgeType: "DEPLOYS",
                            confidence: 0.91,
                            source: "msw",
                            evidence: "Staging deployment completed 45 minutes after merge.",
                            provider: "github",
                            repoId: "repo:web-app",
                        },
                        {
                            edgeId: "demo-deploy-incident",
                            sourceType: "deployment",
                            sourceId: "deploy-123",
                            targetType: "incident",
                            targetId: "inc-42",
                            edgeType: "LINKED_INCIDENT",
                            confidence: 0.74,
                            source: "msw",
                            evidence: "Incident opened inside the post-deploy observation window.",
                            provider: "github",
                            repoId: "repo:web-app",
                        },
                    ],
                },
            },
        });
    }

    if (query.includes("ACRRepositoryScopes")) {
        return HttpResponse.json({
            data: {
                catalog: {
                    values: [{ count: 1, value: "full-chaos/dev-health-acr" }],
                },
            },
        });
    }

    // Catalog dimension values for AI filter bar dropdowns.
    if (query.includes("CatalogValues") || query.includes("catalog(")) {
        const dim =
            typeof vars.dimension === "string"
                ? vars.dimension
                : (vars.dimension?.dimension ?? "TEAM");
        return HttpResponse.json({ data: { catalog: catalogValuesResponse(dim) } });
    }

    if (query.includes("CognitiveLoad") || query.includes("cognitiveLoad")) {
        const input = (variables.input ?? {}) as { orgId?: string; teamId?: string | null };
        const days = Array.from({ length: 14 }, (_, i) => {
            const d = new Date(Date.UTC(2026, 4, 26 + i));

            return {
                day: d.toISOString().slice(0, 10),
                prInterruptionLoad: 12 + (i % 3),
                contextSpreadCount: 7 + (i % 4),
                reviewRequestLoad: 9 + (i % 2),
                developerState: "MEASURED",
                afterHoursCommitRatio: 0.18,
                weekendCommitRatio: 0.12,
            };
        });

        return HttpResponse.json({
            data: {
                cognitiveLoad: {
                    orgId: input.orgId ?? "e2e-org",
                    teamId: input.teamId ?? null,
                    totalDays: days.length,
                    signals: days,
                },
            },
        });
    }

    // Default: empty data.
    return HttpResponse.json({ data: {} });
}

// ---------------------------------------------------------------------------
// Stateful first-run onboarding fixture (CHAOS-2670 / CHAOS-2684)
//
// The guided journey reads its routing target server-side from C1
// (`/auth/onboarding/state`) and its dashboard surface from C2
// (`/admin/setup/status`). To let one orgless user walk workspace ->
// integration -> complete -> dashboard deterministically, these endpoints
// share a small progress object that advances as the user creates a
// workspace, skips, or connects an integration. A test-only reset endpoint
// restores the initial orgless state between specs. This module-level state
// is per mock-server process; the guided Playwright suite runs against a
// dedicated mock backend so it never contaminates the flag-off suite.
// ---------------------------------------------------------------------------

type OnboardingProgress = {
    orgCreated: boolean;
    orgId: string | null;
    orgName: string | null;
    integrationConnected: boolean;
    integrationSkipped: boolean;
};

const INITIAL_ONBOARDING_PROGRESS: OnboardingProgress = {
    orgCreated: false,
    orgId: null,
    orgName: null,
    integrationConnected: false,
    integrationSkipped: false,
};

const onboardingProgress: OnboardingProgress = { ...INITIAL_ONBOARDING_PROGRESS };

// CHAOS-2670 / CHAOS-2684: stateful register store. The signup form POSTs to
// /api/v1/auth/register; recording the email here lets the login handler
// recognize the SAME fresh signup as an ORGLESS needs_onboarding user, so a
// single email can drive signup -> signin -> guided onboarding (rather than the
// register handler returning a bare { registered: true } and the journey having
// to fall back to a different canned login user). Cleared on reset.
const registeredOrglessUsers = new Map<string, { password: string; fullName: string | null }>();
// The refresh tokens the mock issued to those signups, by token: only these map back to the signup.
const registeredRefreshTokens = new Map<string, string>();

function resetOnboardingProgress(overrides?: Partial<OnboardingProgress>) {
    Object.assign(onboardingProgress, INITIAL_ONBOARDING_PROGRESS, overrides ?? {});
    registeredOrglessUsers.clear();
    registeredRefreshTokens.clear();
}

/** C1 next_step derived from progress (deterministic, mirrors the backend). */
function onboardingNextStep(): "workspace" | "integration" | "complete" {
    if (!onboardingProgress.orgCreated) return "workspace";
    if (!onboardingProgress.integrationConnected && !onboardingProgress.integrationSkipped) {
        return "integration";
    }
    return "complete";
}

/** Build the C1 `/auth/onboarding/state` body from the shared progress. */
function buildOnboardingState() {
    const integrationResolved =
        onboardingProgress.integrationConnected || onboardingProgress.integrationSkipped;
    return {
        needs_onboarding: !(onboardingProgress.orgCreated && integrationResolved),
        org_created: onboardingProgress.orgCreated,
        org_id: onboardingProgress.orgId,
        org_name: onboardingProgress.orgName,
        first_integration_connected: onboardingProgress.integrationConnected,
        integration_skipped: onboardingProgress.integrationSkipped,
        recommended_provider: "github",
        next_step: onboardingNextStep(),
        blocker: null,
    };
}

/** Build the C2 `/admin/setup/status` body from the shared progress. */
function buildSetupStatus() {
    const nextAction = onboardingProgress.integrationConnected
        ? "select_repositories"
        : onboardingProgress.integrationSkipped
          ? "complete"
          : "connect_integration";
    return {
        has_integration: onboardingProgress.integrationConnected,
        providers: onboardingProgress.integrationConnected ? ["github"] : [],
        has_sync_config: false,
        sync_config_id: null,
        first_sync_started: false,
        first_sync_completed: false,
        sync_status: "none",
        selected_repositories_count: 0,
        last_sync_error: null,
        can_start_sync: false,
        next_action: nextAction,
        blocker: null,
    };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

// The users a sign-in answers, so a refresh can answer the same user (CHAOS-13394). Each sign-in
// gets its own refresh token; a refresh rotates `mock-<x>` to `mock-refreshed-<x>`.
function ownerUser(email: string): UserInfo {
    return {
        id: "e2e-user-1",
        email,
        org_id: "org-e2e",
        role: "owner",
        is_superuser: true,
        permissions: ["read", "write"],
    };
}

function orglessUser(id: string, email: string): UserInfo {
    return {
        id,
        email,
        org_id: null,
        role: "member",
        is_superuser: false,
        permissions: ["read", "write"],
    };
}

const MEMBER_USER: UserInfo = {
    id: "e2e-member-1",
    email: "member@example.com",
    org_id: "org-e2e",
    role: "member",
    is_superuser: false,
    permissions: ["read"],
};

const INVITED_REFRESH_TOKEN = "mock-invited-refresh-token-e2e";
// The invite tokens a success consumed; the onboarding reset route clears them.
const consumedInvites = new Set<string>();

const REGISTERED_REFRESH_PREFIX = "mock-registered-refresh-token-e2e.";
const REFRESHED_PREFIX = "mock-refreshed-";

function baseRefreshToken(token: string): string {
    return token.startsWith(REFRESHED_PREFIX)
        ? `mock-${token.slice(REFRESHED_PREFIX.length)}`
        : token;
}

// A refresh answers the session principal of the credential: the invitee's own session, the orgless
// sign-in's subject (so the invite still binds to it), and the shared refreshed one otherwise.
function pairOwnerForRefreshToken(base: string): MockWho {
    if (base === INVITED_REFRESH_TOKEN) return "invited";
    if (base === "mock-newuser-refresh-token-e2e") return "orgless";
    return "refreshed";
}

function rotatedRefreshToken(token: string): string {
    return `${REFRESHED_PREFIX}${baseRefreshToken(token).slice("mock-".length)}`;
}

function userForRefreshToken(token: string): UserInfo | undefined {
    const base = baseRefreshToken(token);
    switch (base) {
        case "mock-refresh-token-e2e":
            return ownerUser("admin@devhealth.example");
        case "mock-legacy-refresh-token-e2e":
            return ownerUser("test@example.com");
        case "mock-expiring-admin-refresh-token-e2e":
            return ownerUser("admin-refresh@devhealth.example");
        case "mock-member-refresh-token-e2e":
            return MEMBER_USER;
        case "mock-newuser-refresh-token-e2e":
            return orglessUser("e2e-user-new", "newuser@example.com");
        case INVITED_REFRESH_TOKEN:
            // The invitee keeps the account they signed in with; the invite adds the membership.
            return { ...orglessUser("e2e-user-new", "newuser@example.com"), org_id: "org-e2e" };
    }
    const email = registeredRefreshTokens.get(base);
    return email === undefined ? undefined : orglessUser(`e2e-user-${email}`, email);
}

export const handlers = [
    ...pagerDutyHandlers,
    // ---- Auth (for e2e test authentication) ----
    // Sign-out step 1 (CHAOS-12096): web's /api/auth/revoke-session calls Ops logout.
    http.post("*/api/v1/auth/logout", () => HttpResponse.json({ message: "Logout successful" })),
    http.post("*/api/v1/auth/login", async ({ request }) => {
        const body = (await request.json()) as {
            email?: string;
            password?: string;
        } | null;
        if (!body?.email || !body?.password) {
            return HttpResponse.json({ detail: "Missing credentials" }, { status: 400 });
        }
        // Canonical e2e users with DELIBERATELY distinct purposes:
        //   admin@devhealth.example — shared authenticated product setup account.
        //   newuser@example.com — ORGLESS new signup (org_id null,
        //     needs_onboarding true). Drives the first-run onboarding journey.
        //   test@example.com    — legacy already-ONBOARDED owner fixture used
        //     by focused authentication specs.
        if (body.email === "newuser@example.com" && body.password === "password123") {
            return HttpResponse.json<LoginResponseBody>({
                user: orglessUser("e2e-user-new", "newuser@example.com"),
                ...mockPair("orgless"),
                refresh_token: "mock-newuser-refresh-token-e2e",
                token_type: "bearer",
                expires_in: 86400,
                needs_onboarding: true,
            });
        }
        // Dynamically registered ORGLESS users (stateful register handler). A
        // fresh signup recorded by /api/v1/auth/register signs in HERE with its
        // OWN email as a needs_onboarding user, so the guided journey is a
        // genuine same-user signup -> signin -> onboarding flow (CHAOS-2670).
        const registered = registeredOrglessUsers.get(body.email);
        if (registered && body.password === registered.password) {
            const refreshToken = `${REGISTERED_REFRESH_PREFIX}${Buffer.from(body.email).toString("base64url")}`;
            registeredRefreshTokens.set(refreshToken, body.email);
            return HttpResponse.json<LoginResponseBody>({
                user: orglessUser(`e2e-user-${body.email}`, body.email),
                ...mockPair("admin"),
                refresh_token: refreshToken,
                token_type: "bearer",
                expires_in: 86400,
                needs_onboarding: true,
            });
        }
        if (body.email === "member@example.com" && body.password === "password123") {
            return HttpResponse.json<LoginResponseBody>({
                user: MEMBER_USER,
                ...mockPair("member"),
                refresh_token: "mock-member-refresh-token-e2e",
                token_type: "bearer",
                expires_in: 86400,
                needs_onboarding: false,
            });
        }
        // The platform admin again, with an access token web must refresh on its next request.
        if (body.email === "admin-refresh@devhealth.example" && body.password === "devhealth123") {
            return HttpResponse.json<LoginResponseBody>({
                user: ownerUser(body.email),
                ...mockExpiringPair(),
                refresh_token: "mock-expiring-admin-refresh-token-e2e",
                token_type: "bearer",
                expires_in: 301,
                needs_onboarding: false,
            });
        }
        const isCanonicalAdmin =
            body.email === "admin@devhealth.example" && body.password === "devhealth123";
        const isLegacyProductUser =
            body.email === "test@example.com" && body.password === "password123";
        if (!isCanonicalAdmin && !isLegacyProductUser) {
            return HttpResponse.json({ detail: "Invalid email or password" }, { status: 401 });
        }
        return HttpResponse.json<LoginResponseBody>({
            user: ownerUser(body.email),
            ...mockPair("admin"),
            refresh_token: isCanonicalAdmin
                ? "mock-refresh-token-e2e"
                : "mock-legacy-refresh-token-e2e",
            token_type: "bearer",
            expires_in: 86400,
            needs_onboarding: false,
        });
    }),

    http.post("*/api/v1/auth/validate", () =>
        HttpResponse.json<TokenValidateResponseBody>({ valid: true }),
    ),

    http.post("*/api/v1/auth/refresh", async ({ request }) => {
        const body = (await request.json().catch(() => null)) as { refresh_token?: unknown } | null;
        const token = typeof body?.refresh_token === "string" ? body.refresh_token : "";
        const user = userForRefreshToken(token);
        if (user !== undefined) {
            return HttpResponse.json<TokenRefreshResponseBody>({
                ...mockPair(pairOwnerForRefreshToken(baseRefreshToken(token))),
                refresh_token: rotatedRefreshToken(token),
                token_type: "bearer",
                expires_in: 86400,
                user,
            });
        }
        // A refresh token no sign-in above issued (the onboarding pair): the answer it always had,
        // with a rotated token that maps to no sign-in either.
        return HttpResponse.json<TokenRefreshResponseBody>({
            ...mockPair("refreshed"),
            refresh_token: "mock-unissued-refreshed-refresh-token-e2e",
            token_type: "bearer",
            expires_in: 86400,
            user: {
                id: "e2e-user-1",
                email: "test@example.com",
                org_id: "org-e2e",
                role: "owner",
                is_superuser: false,
            },
        });
    }),

    http.get("*/api/v1/auth/me/organizations", () =>
        HttpResponse.json({
            active_org_id: "org-e2e",
            organizations: [
                {
                    id: "org-e2e",
                    slug: "e2e-org",
                    name: "E2E Organization",
                    tier: "community",
                    role: "owner",
                    joined_at: "2026-01-01T00:00:00Z",
                    has_data: true,
                    last_metrics_at: "2026-05-19T00:00:00Z",
                },
            ],
        }),
    ),

    // CHAOS-9513: the signed-in user changes their own password. A current password of
    // "wrong-password-1" is refused, a new one that is too short fails the policy, anything else
    // answers a fresh token pair like switch-org.
    http.post("*/api/v1/auth/change-password", async ({ request }) => {
        const body = (await request.json()) as { current_password?: string; new_password?: string };
        if (body.current_password === "wrong-password-1") {
            return HttpResponse.json(
                { detail: "Current password verification failed" },
                { status: 403 },
            );
        }
        if ((body.new_password ?? "").length < 12) {
            return HttpResponse.json(
                {
                    detail: {
                        violations: ["Password must be at least 12 characters long"],
                    },
                },
                { status: 422 },
            );
        }
        return HttpResponse.json<LoginResponseBody>({
            user: {
                id: "e2e-user-1",
                email: "test@example.com",
                org_id: "org-e2e",
                role: "owner",
                is_superuser: true,
                permissions: ["read", "write"],
            },
            ...mockPair("admin"),
            refresh_token: "mock-refresh-token-e2e",
            token_type: "bearer",
            expires_in: 86400,
            needs_onboarding: false,
        });
    }),

    http.post("*/api/v1/auth/switch-org", () =>
        HttpResponse.json<LoginResponseBody>({
            user: {
                id: "e2e-user-1",
                email: "test@example.com",
                org_id: "org-e2e",
                role: "owner",
                is_superuser: true,
                permissions: ["read", "write"],
            },
            ...mockPair("admin"),
            refresh_token: "mock-refresh-token-e2e",
            token_type: "bearer",
            expires_in: 86400,
            needs_onboarding: false,
        }),
    ),

    // CHAOS-14917: accept-invite, one synthetic token per page state. The refusals are go-api's
    // answers (internal/api/session/invites.go); a success answers a pair for the invited org.
    http.post("*/api/v1/auth/accept-invite", async ({ request }) => {
        const refuse = (status: number, message: string) =>
            HttpResponse.json({ detail: { message } }, { status });
        // go-api binds the invite to its verified caller: no verified bearer is a 401, before the body.
        const caller = mockBearerClaims(request.headers.get("authorization"));
        if (caller === undefined) {
            return HttpResponse.json({ detail: "Not authenticated" }, { status: 401 });
        }
        const body = (await request.json()) as { token?: string };
        switch (body.token) {
            case "e2e-invite-expired":
                return refuse(400, "Invalid or expired invite");
            case "e2e-invite-member":
                return refuse(400, "User is already a member of this organization");
            case "e2e-invite-other-email":
                return refuse(403, "invite_email_mismatch");
            case "e2e-invite-unverified":
                return refuse(403, "invite_email_unverified");
            case "e2e-invite-org-gone":
                return refuse(404, "Organization not found");
            case "e2e-invite-unavailable":
                return refuse(503, "Service temporarily unavailable");
            case "e2e-invite-ok":
                // A success consumes it: the next accept, by any caller, is the refusal of a used invite.
                if (consumedInvites.has(body.token)) {
                    return refuse(400, "Invalid or expired invite");
                }
                // The invite is for the orgless sign-in account (by subject, so it holds across the
                // session change); another account is refused.
                if (caller.sub !== mockPrincipal("orgless").sub) {
                    return refuse(403, "invite_email_mismatch");
                }
                consumedInvites.add(body.token);
                return HttpResponse.json({
                    ...mockPair("invited"),
                    refresh_token: INVITED_REFRESH_TOKEN,
                    token_type: "bearer",
                    expires_in: 86400,
                    org_id: "org-e2e",
                    org_name: "E2E Org",
                    role: "member",
                });
            default:
                return refuse(400, "Invalid or expired invite");
        }
    }),

    // CHAOS-2670 C1: onboarding state, derived from the shared progress object
    // so the guided journey advances deterministically as the user creates a
    // workspace / skips / connects. Fresh state = orgless user at the workspace
    // step (next_step "workspace").
    http.get("*/api/v1/auth/onboarding/state", () => HttpResponse.json(buildOnboardingState())),

    // Test-only: reset the guided onboarding progress between specs. Lives under
    // the public, proxied /api/v1/auth prefix so it can be called before
    // sign-in. Optional body { step: "workspace" | "integration" | "complete",
    // connected?: boolean } seeds a specific starting point.
    http.post("*/api/v1/auth/onboarding/reset", async ({ request }) => {
        let body: { step?: string; connected?: boolean } | null = null;
        try {
            body = (await request.json()) as { step?: string; connected?: boolean };
        } catch {
            body = null;
        }
        const overrides: Partial<OnboardingProgress> = {};
        if (body?.step === "integration" || body?.step === "complete" || body?.connected) {
            overrides.orgCreated = true;
            overrides.orgId = "org-new";
            overrides.orgName = "Acme Inc";
        }
        if (body?.step === "complete") {
            overrides.integrationSkipped = true;
        }
        if (body?.connected) {
            overrides.integrationConnected = true;
        }
        resetOnboardingProgress(overrides);
        consumedInvites.clear();
        return HttpResponse.json(buildOnboardingState());
    }),

    // CHAOS-2670 C6: persist integration skip, advancing the shared progress to
    // the completion step; returns the updated C1 state.
    http.post("*/api/v1/auth/onboarding/skip-integration", () => {
        onboardingProgress.integrationSkipped = true;
        return HttpResponse.json(buildOnboardingState());
    }),

    // CHAOS-2670 C2: admin setup status, derived from the shared progress so the
    // dashboard setup banner reflects the path taken (skipped vs sync-pending vs
    // no-integration). Fresh state = no integration yet.
    http.get("*/api/v1/admin/setup/status", () => HttpResponse.json(buildSetupStatus())),

    http.get("*/api/v1/billing/invoices", ({ request }) => {
        const url = new URL(request.url);
        const status = url.searchParams.get("status");
        const item = SAMPLE_INVOICE;
        const items = status && status.length > 0 ? (item.status === status ? [item] : []) : [item];
        return HttpResponse.json({
            items,
            total: items.length,
            limit: Number(url.searchParams.get("limit") ?? "20"),
            offset: Number(url.searchParams.get("offset") ?? "0"),
        });
    }),

    http.get("*/api/v1/billing/invoices/:invoiceId", ({ params }) => {
        if (params.invoiceId !== SAMPLE_INVOICE.id) {
            return HttpResponse.json({ detail: "Invoice not found" }, { status: 404 });
        }
        return HttpResponse.json(SAMPLE_INVOICE);
    }),

    http.post("*/api/v1/billing/invoices/:invoiceId/void", ({ params }) => {
        if (params.invoiceId !== SAMPLE_INVOICE.id) {
            return HttpResponse.json({ detail: "Invoice not found" }, { status: 404 });
        }

        return HttpResponse.json({
            ...SAMPLE_INVOICE,
            status: "void",
            amount_remaining: 0,
            voided_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        });
    }),

    // ---- Org self-service profile update ----
    http.patch("*/api/v1/orgs/me", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown> | null;
        return HttpResponse.json({
            id: "org-e2e",
            slug: "my-organization-e2e",
            name: typeof body?.name === "string" ? body.name : "My Organization",
            description: typeof body?.description === "string" ? body.description : null,
            tier: "community",
            settings: {},
            is_active: true,
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: new Date().toISOString(),
        });
    }),

    // ---- Subscriptions ----
    http.get("*/api/v1/billing/subscriptions/list", ({ request }) => {
        const url = new URL(request.url);
        return HttpResponse.json({
            items: [SAMPLE_SUBSCRIPTION],
            total: 1,
            limit: Number(url.searchParams.get("limit") ?? "20"),
            offset: Number(url.searchParams.get("offset") ?? "0"),
        });
    }),

    http.get("*/api/v1/billing/subscriptions", () => {
        return HttpResponse.json(SAMPLE_SUBSCRIPTION);
    }),

    http.get("*/api/v1/billing/subscriptions/history", () =>
        HttpResponse.json({
            items: [],
            total: 0,
            limit: 25,
            offset: 0,
        }),
    ),

    http.post("*/api/v1/billing/subscriptions/change-plan", () =>
        HttpResponse.json({ status: "plan_change_scheduled" }),
    ),

    http.post("*/api/v1/billing/subscriptions/cancel", () =>
        HttpResponse.json({ status: "cancellation_scheduled" }),
    ),

    http.post("*/api/v1/billing/subscriptions/reactivate", () =>
        HttpResponse.json({ status: "reactivated" }),
    ),

    http.get("*/api/v1/licensing/entitlements/:orgId", ({ params }) => {
        const orgId = String(params.orgId ?? MOCK_ORG_ENTITLEMENTS.org_id);
        const scenario = getEntitlementScenario();
        if (scenario === "error") {
            return HttpResponse.json({ detail: "Entitlements unavailable" }, { status: 503 });
        }
        return HttpResponse.json({
            ...MOCK_ORG_ENTITLEMENTS,
            org_id: orgId,
            is_valid: scenario !== "invalid",
            features:
                scenario === "provisioned"
                    ? {
                          ...MOCK_ORG_ENTITLEMENTS.features,
                          agent_context_runtime: true,
                          ask_dev: true,
                      }
                    : scenario === "unprovisioned"
                      ? { ...MOCK_ORG_ENTITLEMENTS.features, ask_dev: false }
                      : scenario === "legacy-grant-only"
                        ? {
                              ...MOCK_ORG_ENTITLEMENTS.features,
                              agent_context_runtime: true,
                              ask_dev: false,
                          }
                        : scenario === "provisioned-investment"
                          ? {
                                ...MOCK_ORG_ENTITLEMENTS.features,
                                agent_context_runtime: true,
                                ask_dev: true,
                                investment_view: true,
                            }
                          : scenario === "ask-dev-off"
                            ? {
                                  ...MOCK_ORG_ENTITLEMENTS.features,
                                  agent_context_runtime: true,
                                  ask_dev: false,
                              }
                            : scenario === "ask-dev-enabled"
                              ? {
                                    ...MOCK_ORG_ENTITLEMENTS.features,
                                    agent_context_runtime: true,
                                    ask_dev: true,
                                }
                              : scenario === "capacity-enabled"
                                ? { ...MOCK_ORG_ENTITLEMENTS.features, capacity_forecast: true }
                                : scenario === "investment-enabled"
                                  ? { ...MOCK_ORG_ENTITLEMENTS.features, investment_view: true }
                                  : scenario === "canonical-enabled"
                                    ? {
                                          ...MOCK_ORG_ENTITLEMENTS.features,
                                          canonical_incident_ingestion: true,
                                      }
                                    : scenario === "canonical-disabled"
                                      ? {
                                            ...MOCK_ORG_ENTITLEMENTS.features,
                                            canonical_incident_ingestion: false,
                                        }
                                      : MOCK_ORG_ENTITLEMENTS.features,
        });
    }),

    http.post("*/api/v1/product-telemetry/events", () => new HttpResponse(null, { status: 204 })),

    http.get("*/api/v1/billing/refunds", ({ request }) => {
        const url = new URL(request.url);
        return HttpResponse.json({
            items: [SAMPLE_REFUND],
            total: 1,
            limit: Number(url.searchParams.get("limit") ?? "20"),
            offset: Number(url.searchParams.get("offset") ?? "0"),
        });
    }),

    http.post("*/api/v1/billing/refunds", () => HttpResponse.json(SAMPLE_REFUND)),

    http.get("*/api/v1/billing/audit", ({ request }) => {
        const url = new URL(request.url);
        return HttpResponse.json({
            items: [SAMPLE_BILLING_AUDIT],
            total: 1,
            limit: Number(url.searchParams.get("limit") ?? "50"),
            offset: Number(url.searchParams.get("offset") ?? "0"),
        });
    }),

    http.get("*/api/v1/billing/audit/:id", ({ params }) => {
        if (params.id !== SAMPLE_BILLING_AUDIT.id) {
            return HttpResponse.json({ detail: "Audit entry not found" }, { status: 404 });
        }
        return HttpResponse.json(SAMPLE_BILLING_AUDIT);
    }),

    http.post("*/api/v1/billing/audit/:id/resolve", ({ params }) => {
        if (params.id !== SAMPLE_BILLING_AUDIT.id) {
            return HttpResponse.json({ detail: "Audit entry not found" }, { status: 404 });
        }
        return HttpResponse.json({
            ...SAMPLE_BILLING_AUDIT,
            reconciliation_status: "matched",
        });
    }),

    http.post("*/api/v1/billing/reconcile", () =>
        HttpResponse.json({
            started_at: "2026-02-02T10:00:00.000Z",
            completed_at: "2026-02-02T10:00:05.000Z",
            subscriptions_checked: 1,
            invoices_checked: 1,
            refunds_checked: 1,
            mismatches: [],
            missing_local: [],
            missing_stripe: [],
        }),
    ),

    // ---- Health & Meta ----
    http.get("*/health", () => HttpResponse.json({ status: "ok", services: { api: "mock" } })),

    http.get("*/api/v1/meta", () =>
        HttpResponse.json({
            backend: "sqlite",
            version: "test",
            last_ingest_at: new Date().toISOString(),
            coverage: { repos: 10 },
            limits: { drilldown_max: 200 },
            supported_endpoints: ["/api/v1/home", "/api/v1/meta"],
        }),
    ),

    http.get("*/api/v1/filters/options", () =>
        HttpResponse.json({
            teams: ["core", "growth", "infra", "platform"],
            repos: ["dev-health-web", "dev-health-ops", "frontend-web"],
            services: ["web", "api", "analytics"],
            developers: [
                "alex.harper@example.com",
                "jordan.lee@example.com",
                "metrics-owner@example.com",
                "bot@users.noreply.github.com",
            ],
            developer_names: {
                "alex.harper@example.com": "Alex Harper",
                "jordan.lee@example.com": "Jordan Lee",
            },
            // CHAOS-11938: repository id -> name, as ops serves it (`toString(repos.id)`); the
            // filter holds names, so a page maps a name back to its id through this.
            repo_names: {
                "00000000-0000-4000-8000-0000000e2e01": "dev-health-web",
                "00000000-0000-4000-8000-0000000e2e02": "dev-health-ops",
            },
            work_category: ["feature", "maintenance", "support"],
            issue_type: ["bug", "story", "task"],
            flow_stage: ["review", "build", "deploy"],
        }),
    ),

    http.get("*/api/v1/billing/plans", ({ request }) => {
        const url = new URL(request.url);
        const includeInactive = url.searchParams.get("include_inactive") === "true";
        return HttpResponse.json<MockBillingPlan[]>(
            includeInactive
                ? MOCK_BILLING_PLANS
                : MOCK_BILLING_PLANS.filter((plan) => plan.is_active),
        );
    }),

    http.post("*/api/v1/billing/plans", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        const id = `plan-${String(body.key ?? "new")}-${Date.now()}`;
        const prices = Array.isArray(body.prices) ? body.prices : [];
        const created = {
            id,
            key: String(body.key ?? "new"),
            name: String(body.name ?? "New Plan"),
            description: (body.description as string | null) ?? null,
            tier: String(body.tier ?? "team"),
            is_active: body.is_active !== false,
            display_order: Number(body.display_order ?? 0),
            stripe_product_id: null,
            metadata: {},
            prices: prices.map((price, index) => {
                const p = price as Record<string, unknown>;
                return {
                    id: `${id}-price-${index}`,
                    plan_id: id,
                    interval: String(p.interval ?? "monthly"),
                    amount: Number(p.amount ?? 0),
                    currency: String(p.currency ?? "usd"),
                    is_active: p.is_active !== false,
                    stripe_price_id: null,
                };
            }),
            bundles: [],
        };
        MOCK_BILLING_PLANS.push(created);
        return HttpResponse.json(created);
    }),

    http.put("*/api/v1/billing/plans/:id", async ({ params, request }) => {
        const planId = params.id as string;
        const body = (await request.json()) as Record<string, unknown>;
        const plan = MOCK_BILLING_PLANS.find((item) => item.id === planId);
        if (!plan) {
            return HttpResponse.json({ detail: "Plan not found" }, { status: 404 });
        }
        plan.name = String(body.name ?? plan.name);
        plan.key = String(body.key ?? plan.key);
        plan.tier = String(body.tier ?? plan.tier);
        plan.description = (body.description as string | null) ?? plan.description;
        plan.display_order = Number(body.display_order ?? plan.display_order);
        if (typeof body.is_active === "boolean") {
            plan.is_active = body.is_active;
        }
        if (Array.isArray(body.prices)) {
            plan.prices = body.prices.map((price, index) => {
                const p = price as Record<string, unknown>;
                return {
                    id: `${plan.id}-price-${index}`,
                    plan_id: plan.id,
                    interval: String(p.interval ?? "monthly"),
                    amount: Number(p.amount ?? 0),
                    currency: String(p.currency ?? "usd"),
                    is_active: p.is_active !== false,
                    stripe_price_id: null,
                };
            });
        }
        return HttpResponse.json(plan);
    }),

    http.delete("*/api/v1/billing/plans/:id", ({ params }) => {
        const planId = params.id as string;
        const plan = MOCK_BILLING_PLANS.find((item) => item.id === planId);
        if (!plan) {
            return HttpResponse.json({ detail: "Plan not found" }, { status: 404 });
        }
        plan.is_active = false;
        return HttpResponse.json({ deleted: true });
    }),

    http.post("*/api/v1/billing/plans/:id/sync-stripe", ({ params }) => {
        const planId = params.id as string;
        const plan = MOCK_BILLING_PLANS.find((item) => item.id === planId);
        if (!plan) {
            return HttpResponse.json({ detail: "Plan not found" }, { status: 404 });
        }
        plan.stripe_product_id = plan.stripe_product_id ?? `prod_${plan.id}`;
        plan.prices = plan.prices.map((price) => ({
            ...price,
            stripe_price_id: price.stripe_price_id ?? `price_${price.id}`,
        }));
        return HttpResponse.json(plan);
    }),

    // ---- Home ----
    http.post("*/api/v1/home", () => HttpResponse.json(homeRestFixture())),

    // ---- Investment ----
    http.post("*/api/v1/investment", () => HttpResponse.json(investmentMixSample)),

    http.post("*/api/v1/investment/explain", () =>
        HttpResponse.json({
            summary:
                "This view suggests effort leans toward a small number of dominant themes, with subcategories providing the specific intent behind that allocation.",
            top_findings: [
                {
                    finding:
                        "Subcategory distribution appears concentrated in the leading theme families.",
                    evidence: {
                        theme: Object.keys(investmentMixSample.theme_distribution)[0] || "Unknown",
                        share_pct: 40,
                        evidence_quality_band: "moderate",
                    },
                },
                {
                    finding:
                        "Repo scope destinations are derived from connected work-unit evidence only.",
                    evidence: { theme: "Cross-cutting", share_pct: 15 },
                },
            ],
            confidence: {
                level: "moderate",
                drivers: ["high_uncertainty_spread"],
                band_mix: { moderate: 0.6, low: 0.4 },
            },
        }),
    ),

    // ---- Work Units ----
    http.post("*/api/v1/work-units", () => HttpResponse.json(workUnitInvestmentsSample)),

    http.post("*/api/v1/work-units/:id/explain", () =>
        HttpResponse.json({
            summary: "Sample explanation for this work unit.",
            themes: {},
            evidence: [],
        }),
    ),

    // ---- Sankey ----
    http.post("*/api/v1/sankey", async ({ request }) => {
        const body = (await request.json()) as { mode?: string } | null;
        const mode = body?.mode ?? "state";
        const data = SANKEY_RESPONSES[mode] ?? SANKEY_RESPONSES.state;
        return HttpResponse.json(data);
    }),

    // ---- Heatmap ----
    http.get("*/api/v1/heatmap", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("type") === "risk") {
            return HttpResponse.json(hotspotHeatmapSample);
        }
        return HttpResponse.json(reviewHeatmapSample);
    }),

    // ---- Flame ----
    http.get("*/api/v1/flame/aggregated", ({ request }) => {
        const url = new URL(request.url);
        const mode = url.searchParams.get("mode") ?? "cycle_breakdown";
        const data = FLAME_RESPONSES[mode] ?? FLAME_RESPONSES.cycle_breakdown;
        return HttpResponse.json(data);
    }),

    http.get("*/api/v1/flame", ({ request }) => {
        const url = new URL(request.url);
        const entityType = url.searchParams.get("entity_type") ?? "issue";
        const entityId = url.searchParams.get("entity_id") ?? "sample-entity";

        if (entityType === "deployment" && entityId === "missing-flame") {
            return HttpResponse.json({ detail: "Not found" }, { status: 404 });
        }

        // CHAOS-12240: an issue flame with the work item's one repository, which ops serves since
        // CHAOS-12563, and one without it.
        if (entityType === "issue" && entityId.startsWith("gh:full-chaos/dev-health-web#")) {
            const withRepository = entityId.endsWith("#4242");
            return HttpResponse.json({
                entity: {
                    work_item_id: entityId,
                    title: withRepository
                        ? "Propose the work item as Ask Dev context"
                        : "A work item",
                    provider: "github",
                    type: "issue",
                    status: "in_progress",
                    repo_id: withRepository ? "cd620f84-2602-8dea-7809-8d1f11825cf4" : null,
                },
                timeline: { start: "2026-10-20T09:00:00Z", end: "2026-10-28T17:00:00Z" },
                frames: [
                    {
                        id: `${entityId}:work`,
                        parent_id: null,
                        label: "Active work",
                        start: "2026-10-20T09:00:00Z",
                        end: "2026-10-28T17:00:00Z",
                        state: "active",
                        category: "planned",
                    },
                ],
            });
        }

        if (entityType !== "deployment") {
            return HttpResponse.json(cycleBreakdownFlameSample);
        }

        return HttpResponse.json(buildDeploymentFlameResponse(entityId));
    }),

    // ---- Quadrant ----
    http.get("*/api/v1/quadrant", ({ request }) => {
        const url = new URL(request.url);
        const type = url.searchParams.get("type") ?? "cycle_throughput";

        const QUADRANT_AXES: Record<
            string,
            {
                x: { metric: string; label: string; unit: string };
                y: { metric: string; label: string; unit: string };
            }
        > = {
            cycle_throughput: {
                x: { metric: "cycle_time", label: "Cycle Time", unit: "hours" },
                y: { metric: "throughput", label: "Throughput", unit: "PRs/week" },
            },
            wip_throughput: {
                x: { metric: "wip", label: "WIP", unit: "items" },
                y: { metric: "throughput", label: "Throughput", unit: "PRs/week" },
            },
            churn_throughput: {
                x: { metric: "churn", label: "Churn", unit: "%" },
                y: { metric: "throughput", label: "Throughput", unit: "PRs/week" },
            },
            review_load_latency: {
                x: { metric: "review_load", label: "Review Load", unit: "reviews/dev" },
                y: { metric: "review_latency", label: "Review Latency", unit: "hours" },
            },
        };

        const axes = QUADRANT_AXES[type] ?? QUADRANT_AXES.cycle_throughput;

        // Person grain: the API holds only the subject's own point and weekly history.
        if (url.searchParams.get("scope_type") === "person") {
            const personId = url.searchParams.get("scope_id") ?? "";
            const weeks = ["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"];
            const history = [
                { x: 12, y: 3 },
                { x: 30, y: 5 },
                { x: 18, y: 8 },
                { x: 44, y: 6 },
            ];
            const hasHistory = personId !== "person-new";
            const last = hasHistory ? history[history.length - 1] : { x: 20, y: 4 };
            return HttpResponse.json({
                axes,
                points: [
                    {
                        entity_id: personId,
                        entity_label: personId,
                        x: last.x,
                        y: last.y,
                        window_start: "2026-01-26",
                        window_end: "2026-02-02",
                        evidence_link: "/api/v1/explain?metric=throughput",
                        ...(hasHistory
                            ? {
                                  trajectory: history.map((step, index) => ({
                                      ...step,
                                      window: weeks[index],
                                  })),
                              }
                            : {}),
                    },
                ],
                annotations: [],
            });
        }

        // Team grain (CHAOS-9708): ops serves share-weighted churn keyed by team id.
        if (url.searchParams.get("scope_type") === "service") {
            const teamPoint = (id: string, label: string, x: number, y: number) => ({
                entity_id: id,
                entity_label: label,
                x,
                y,
                window_start: "2026-01-05",
                window_end: "2026-02-02",
                evidence_link: "/api/v1/explain?metric=churn",
            });
            return HttpResponse.json({
                axes,
                points: [
                    teamPoint("team-alpha", "Team Alpha", 4200, 12),
                    teamPoint("team-beta", "Team Beta", 1850, 8),
                    teamPoint("team-gamma", "Team Gamma", 640, 5),
                ],
                annotations: [],
            });
        }

        return HttpResponse.json({
            axes,
            points: [
                {
                    label: "repo-alpha",
                    entity_id: `${type === "churn_throughput" ? "repo" : "team"}-alpha`,
                    entity_label: type === "churn_throughput" ? "repo-alpha" : "Team Alpha",
                    x: 24,
                    y: 12,
                    size: 30,
                },
                {
                    label: "repo-beta",
                    entity_id: `${type === "churn_throughput" ? "repo" : "team"}-beta`,
                    entity_label: type === "churn_throughput" ? "repo-beta" : "Team Beta",
                    x: 48,
                    y: 8,
                    size: 20,
                },
                {
                    label: "repo-gamma",
                    entity_id: `${type === "churn_throughput" ? "repo" : "team"}-gamma`,
                    entity_label: type === "churn_throughput" ? "repo-gamma" : "Team Gamma",
                    x: 72,
                    y: 5,
                    size: 15,
                },
                // CHAOS-8827: an active team with no work in the window (no-data point).
                ...(type === "churn_throughput"
                    ? []
                    : [
                          {
                              entity_id: "team-idle",
                              entity_label: "Team Idle",
                              x: null,
                              y: null,
                              window_start: null,
                              window_end: null,
                              no_data: true,
                          },
                      ]),
            ],
            annotations: [],
        });
    }),

    // ---- People ----
    http.get("*/api/v1/people", ({ request }) => {
        const url = new URL(request.url);
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const everyone = MOCK_PEOPLE.length > 0 ? MOCK_PEOPLE : SAMPLE_PEOPLE;
        const results = q
            ? everyone.filter(
                  (p) =>
                      p.display_name.toLowerCase().includes(q) ||
                      p.identities.some((i) => i.handle.toLowerCase().includes(q)),
              )
            : everyone;
        return HttpResponse.json(results);
    }),

    http.get("*/api/v1/people/:id/summary", ({ params }) => {
        const personId = params.id as string;
        const person = SAMPLE_PEOPLE.find((p) => p.person_id === personId) ?? {
            person_id: personId,
            display_name: personId,
            identities: [],
            active: true,
        };
        return HttpResponse.json({
            person,
            freshness: {
                last_ingested_at: new Date().toISOString(),
                sources: { github: "ok" },
                coverage: { repos: 5, people: 1 },
            },
            identity_coverage_pct: 100,
            deltas: [
                {
                    metric: "cycle_time",
                    label: "Cycle Time",
                    unit: "hours",
                    value: 36,
                    delta_pct: -10,
                },
                {
                    metric: "review_latency",
                    label: "Review Latency",
                    unit: "hours",
                    value: 4,
                    delta_pct: -15,
                },
                {
                    metric: "throughput",
                    label: "Throughput",
                    unit: "PRs/week",
                    value: 8,
                    delta_pct: 5,
                },
                {
                    metric: "churn",
                    label: "Churn",
                    unit: "%",
                    value: 12,
                    delta_pct: -3,
                },
                {
                    metric: "wip_overlap",
                    label: "WIP Overlap",
                    unit: "items",
                    value: 2,
                    delta_pct: 0,
                },
                {
                    metric: "blocked_work",
                    label: "Blocked Work",
                    unit: "%",
                    value: 8,
                    delta_pct: -2,
                },
            ],
            narrative: [{ text: "This person appears to maintain a steady delivery pace." }],
            sections: {
                // The served shape of GET /api/v1/people/{person_id}/summary: arrays.
                work_mix: [
                    { key: "feature", name: "Feature", value: 12 },
                    { key: "bug", name: "Bug", value: 5 },
                    { key: "chore", name: "Chore", value: 3 },
                ],
                flow_breakdown: [
                    { stage: "Active", value: 18.5, unit: "hours" },
                    { stage: "Waiting", value: 6.25, unit: "hours" },
                ],
                collaboration: {
                    reviewers: [
                        {
                            person_id: "person-456",
                            display_name: "Jordan Lee",
                            review_count: 12,
                        },
                    ],
                    authors_reviewed: [
                        {
                            person_id: "person-789",
                            display_name: "Sam Rivera",
                            review_count: 8,
                        },
                    ],
                },
            },
        });
    }),

    http.get("*/api/v1/people/:id/metric", () =>
        HttpResponse.json({
            metric: "cycle_time",
            label: "Cycle Time",
            unit: "hours",
            value: 36,
            delta_pct: -10,
            timeseries: [
                { day: "2025-01-01", value: 40 },
                { day: "2025-01-08", value: 38 },
                { day: "2025-01-15", value: 36 },
            ],
            breakdowns: {
                by_repo: [
                    { label: "dev-health-ops", value: 30 },
                    { label: "dev-health-web", value: 42 },
                ],
            },
        }),
    ),

    http.get("*/api/v1/people/:id/drilldown/:type", ({ params }) =>
        HttpResponse.json({
            items:
                params.type === "prs"
                    ? [
                          {
                              repo_id: "0b1f6a52-6f0b-4f4e-9d0a-1c2d3e4f5a61",
                              repo_name: "dev-health-web",
                              number: 101,
                              title: "Show names on the scope bar",
                              created_at: "2026-09-02T10:00:00Z",
                              merged_at: "2026-09-04T10:00:00Z",
                          },
                          {
                              repo_id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
                              number: 102,
                              title: "Repository with no served name",
                              created_at: "2026-09-05T10:00:00Z",
                              merged_at: null,
                          },
                      ]
                    : [
                          {
                              work_item_id: "5b0c7c0e-3f0a-4a53-9a0e-2d6f6f4c9a11",
                              title: "Slow build on main",
                              repo_names: ["dev-health-web", "dev-health-ops"],
                              provider: "jira",
                              status: "done",
                              started_at: "2026-09-01T10:00:00Z",
                              completed_at: "2026-09-03T10:00:00Z",
                          },
                      ],
            cursor: null,
        }),
    ),

    // ---- Explain ----
    http.post("*/api/v1/explain", async ({ request }) => {
        const body = (await request.json()) as { metric?: string } | null;
        const metric = body?.metric ?? "cycle_time";
        return HttpResponse.json({
            metric,
            label: metric.replace(/_/g, " "),
            unit: "hours",
            value: 42,
            delta_pct: -5,
            drivers: [],
            contributors: metric === "churn" ? churnHotspotContributors : [],
            drilldown_links: {},
        });
    }),

    http.get("*/api/v1/explain", ({ request }) => {
        const metric = new URL(request.url).searchParams.get("metric") ?? "cycle_time";
        return HttpResponse.json({
            metric,
            label: metric.replace(/_/g, " "),
            unit: "hours",
            value: 42,
            delta_pct: -5,
            drivers: [],
            contributors: metric === "churn" ? churnHotspotContributors : [],
            drilldown_links: {},
        });
    }),

    // ---- Drilldown ----
    // Served ops shape: drilldown/prs.go PRItem, drilldown/issues.go IssueItem (no title on non-blocked rows).
    http.post("*/api/v1/drilldown/prs", () =>
        HttpResponse.json({
            items: [
                {
                    repo_id: "repo-1",
                    number: 12,
                    title: "Synthetic PR",
                    author_name: "Synthetic Author",
                    created_at: "2026-05-01T00:00:00Z",
                    merged_at: "2026-05-02T00:00:00Z",
                    first_review_at: "2026-05-01T06:00:00Z",
                    review_latency_hours: 6,
                },
            ],
        }),
    ),

    http.post("*/api/v1/drilldown/issues", async ({ request }) => {
        const body = (await request.json().catch(() => null)) as {
            filters?: { how?: { blocked?: boolean } };
        } | null;
        if (body?.filters?.how?.blocked === true) return HttpResponse.json({ items: [] });
        return HttpResponse.json({
            items: [
                {
                    work_item_id: "wi-1",
                    provider: "github",
                    status: "in_progress",
                    team_id: "team-1",
                    team_name: "Synthetic Team",
                    cycle_time_hours: null,
                    lead_time_hours: null,
                    started_at: "2026-05-01T00:00:00Z",
                    completed_at: null,
                },
            ],
        });
    }),

    // ---- Opportunities ----
    http.post("*/api/v1/opportunities", () =>
        HttpResponse.json({
            items: [
                {
                    id: "reduce-review-latency",
                    title: "Reduce Review Latency",
                    rationale: "Review wait time appears to lengthen cycle time in this window.",
                    evidence_links: ["/api/v1/explain?metric=review_latency"],
                    suggested_experiments: [
                        "Trial a 24h review SLA for the auth squad",
                        "Add a second reviewer to the on-call rota",
                    ],
                },
                {
                    id: "stabilise-flaky-suite",
                    title: "Stabilise the Flaky Suite",
                    rationale:
                        "Retry rates appear elevated; no linked artifacts in this window yet.",
                    evidence_links: [],
                    suggested_experiments: ["Quarantine the top 3 flaky specs and track re-runs"],
                },
            ],
        }),
    ),

    // ---- GraphQL ----
    http.post("*/graphql", async ({ request }) => {
        let body: { query?: string; variables?: Record<string, unknown> } | null = null;
        try {
            body = (await request.json()) as {
                query?: string;
                variables?: Record<string, unknown>;
            };
        } catch (error) {
            console.warn("[msw] Failed to parse GraphQL request body", error);
        }
        return dispatchGraphQL(body?.query ?? "", body?.variables ?? {});
    }),

    http.get("*/graphql", ({ request }) => {
        const url = new URL(request.url);
        const query = url.searchParams.get("query") ?? "";
        const rawVariables = url.searchParams.get("variables");
        let variables: Record<string, unknown> = {};
        if (rawVariables) {
            try {
                variables = JSON.parse(rawVariables) as Record<string, unknown>;
            } catch {
                variables = {};
            }
        }
        return dispatchGraphQL(query, variables);
    }),

    http.post("*/api/v1/auth/register", async ({ request }) => {
        const body = (await request.json()) as {
            email?: string;
            password?: string;
            full_name?: string;
        } | null;
        if (body?.email === "existing@example.com") {
            return HttpResponse.json({ detail: "Email already registered" }, { status: 409 });
        }
        // Stateful: record the fresh signup as an orgless needs_onboarding user so
        // the login handler recognizes the SAME email and drives it through the
        // guided journey (CHAOS-2670 / CHAOS-2684).
        if (body?.email) {
            registeredOrglessUsers.set(body.email, {
                password: typeof body.password === "string" ? body.password : "password123",
                fullName: typeof body.full_name === "string" ? body.full_name : null,
            });
        }
        return HttpResponse.json({ registered: true }, { status: 201 });
    }),

    http.post("*/api/v1/auth/forgot-password", () =>
        HttpResponse.json({
            message: "If an account exists, a reset email was sent.",
        }),
    ),

    http.get("*/api/v1/auth/verify", ({ request }) => {
        const url = new URL(request.url);
        const token = url.searchParams.get("token");
        if (token === "valid-token") {
            return HttpResponse.json({
                message: "Email verified successfully",
                verified: true,
            });
        }
        return HttpResponse.json(
            { detail: { message: "Invalid or expired verification token" } },
            { status: 400 },
        );
    }),

    // CHAOS-2670: workspace creation. Rejects a blank/whitespace org name (the
    // guided workspace step must not silently create an unnamed workspace) and,
    // on success, advances the shared progress to the integration step.
    http.post("*/api/v1/auth/onboard", async ({ request }) => {
        const body = (await request.json().catch(() => null)) as {
            action?: string;
            org_name?: string;
        } | null;
        const orgName = typeof body?.org_name === "string" ? body.org_name.trim() : "";
        if (!orgName) {
            return HttpResponse.json({ detail: "Organization name is required" }, { status: 400 });
        }
        onboardingProgress.orgCreated = true;
        onboardingProgress.orgId = "org-new";
        onboardingProgress.orgName = orgName;
        return HttpResponse.json<OnboardResponseBody>({
            // The onboard answer's pair enters the session, so it is a verified EdDSA pair too.
            ...mockPair("admin"),
            refresh_token: "mock-onboard-refresh",
            token_type: "bearer",
            org_id: "org-new",
            org_name: orgName,
            role: "owner",
            expires_in: 86400,
        });
    }),

    http.get("*/api/v1/orgs/me", () =>
        HttpResponse.json({
            id: "org-e2e",
            slug: "my-organization-e2e",
            name: "My Organization",
            tier: "community",
            is_active: true,
        }),
    ),

    // BYO LLM settings with per-purpose overrides (CHAOS-10040): one stateful org row.
    http.get("*/api/v1/admin/llm-settings", () => {
        if (mockLlmTransient) {
            return HttpResponse.json({ detail: "Internal Server Error" }, { status: 500 });
        }
        return mockLlmUnreadableResponse() ?? HttpResponse.json(mockLlmSettingsBody());
    }),
    http.put("*/api/v1/admin/llm-settings", async ({ request }) => {
        const body = (await request.json()) as Record<string, string | undefined>;
        // Replace: a new default key overwrites the unreadable one; a write that keeps it, or that
        // leaves an override unreadable, is refused with the same 409 (as go-api's response read).
        if (mockLlmUnreadable && !body.purpose) {
            if (body.api_key) mockLlmUnreadable.main = false;
            const refused = mockLlmUnreadableResponse();
            if (refused) return refused;
            mockLlmUnreadable = null;
        }
        if (body.purpose) {
            if (!body.model)
                return HttpResponse.json({ detail: "model required" }, { status: 422 });
            const stored = {
                purpose: body.purpose,
                provider: body.provider,
                model: body.model,
                ...(body.api_key ? { api_key: "sk-o…1234" } : {}),
            };
            mockLlmPurposes[body.purpose] = stored;
            return HttpResponse.json(stored);
        }
        mockLlmDefault = { provider: body.provider, model: body.model, api_key: "sk-d…1234" };
        return HttpResponse.json(mockLlmSettingsBody());
    }),
    // CHAOS-12173: go-api's spend route reads the saved key too, so it answers the same 409 (CHAOS-12172).
    // Otherwise unhandled here, as before.
    http.get("*/api/v1/admin/llm-settings/spend", () => mockLlmUnreadableResponse() ?? undefined),
    // The platform catalog for the asked provider (no key needed), plus the provider's live list for the saved one.
    http.get("*/api/v1/admin/llm-settings/models", ({ request }) => {
        const asked =
            new URL(request.url).searchParams.get("provider") ??
            mockLlmDefault?.provider ??
            "openai";
        const catalog: Record<string, string[]> = {
            openai: ["gpt-4o", "gpt-4o-mini", "gpt-5", "o4-mini"],
            anthropic: ["claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"],
        };
        if (!(asked in catalog))
            return HttpResponse.json(
                { detail: { error: "unknown_provider", feature: "byo_llm" } },
                { status: 400 },
            );
        const live =
            mockLlmDefault && mockLlmDefault.provider === asked ? catalog[asked].slice(0, 2) : [];
        const ids = Array.from(new Set([...live, ...catalog[asked]])).sort();
        return HttpResponse.json({
            provider: asked,
            models: ids
                .map((id) => ({
                    id,
                    source: live.includes(id) ? "live" : "catalog",
                    verified: live.includes(id),
                }))
                .sort((x, y) => Number(y.verified) - Number(x.verified)),
            source: live.length > 0 ? "live" : "catalog",
            reason: null,
            fetched_at: live.length > 0 ? "2026-10-20T12:00:00Z" : null,
        });
    }),
    http.get("*/api/v1/admin/llm-settings/service-model", () =>
        HttpResponse.json(mockServiceModelBody()),
    ),
    http.put("*/api/v1/admin/llm-settings/service-model", async ({ request }) => {
        const body = (await request.json()) as { enabled?: unknown };
        if (typeof body.enabled !== "boolean")
            return HttpResponse.json({ detail: "enabled required" }, { status: 422 });
        if (mockServiceModelManaged)
            return HttpResponse.json(
                {
                    detail: {
                        error: "override_managed",
                        message:
                            "This setting is managed by your plan or support. Contact support to change it.",
                    },
                },
                { status: 409 },
            );
        mockServiceModelOverride = body.enabled;
        return HttpResponse.json(mockServiceModelBody());
    }),
    http.get("*/api/v1/admin/llm-settings/own-model", () => HttpResponse.json(mockOwnModelBody())),
    http.put("*/api/v1/admin/llm-settings/own-model", async ({ request }) => {
        const body = (await request.json()) as { enabled?: unknown };
        if (typeof body.enabled !== "boolean")
            return HttpResponse.json({ detail: "enabled required" }, { status: 422 });
        mockOwnModelEnabled = body.enabled;
        return HttpResponse.json(mockOwnModelBody());
    }),
    http.get("*/api/v1/admin/llm-settings/prompt-cache", () =>
        HttpResponse.json(mockPromptCacheBody()),
    ),
    http.put("*/api/v1/admin/llm-settings/prompt-cache", async ({ request }) => {
        const body = (await request.json()) as { enabled?: unknown };
        if (typeof body.enabled !== "boolean")
            return HttpResponse.json({ detail: "enabled required" }, { status: 422 });
        mockPromptCacheEnabled = body.enabled;
        return HttpResponse.json(mockPromptCacheBody());
    }),
    http.delete("*/api/v1/admin/llm-settings", ({ request }) => {
        const purpose = new URL(request.url).searchParams.get("purpose");
        if (purpose) {
            if (mockLlmUnreadable) {
                mockLlmUnreadable.purposes = mockLlmUnreadable.purposes.filter(
                    (p) => p !== purpose,
                );
            }
            delete mockLlmPurposes[purpose];
            return HttpResponse.json({ deleted: true, purpose });
        }
        if (mockLlmUnreadable) mockLlmUnreadable.main = false;
        mockLlmDefault = null;
        mockPromptCacheEnabled = false;
        return HttpResponse.json({ deleted: true });
    }),

    http.get("*/api/v1/admin/credentials", () =>
        HttpResponse.json<MockCredential[]>([...withPagerDutyCredentials(MOCK_CREDENTIALS)]),
    ),

    http.get("*/api/v1/admin/credentials/:id/repos", ({ request }) => {
        const owner = new URL(request.url).searchParams.get("owner") ?? "myorg";
        const repos = [
            {
                name: "repo-alpha",
                full_name: `${owner}/repo-alpha`,
                description: "Alpha service",
                is_private: false,
                is_archived: false,
                default_branch: "main",
                language: "TypeScript",
                stargazers_count: 0,
                forks_count: 0,
                updated_at: "2026-01-15T00:00:00.000Z",
            },
            {
                name: "repo-beta",
                full_name: `${owner}/repo-beta`,
                description: "Beta service",
                is_private: true,
                is_archived: false,
                default_branch: "main",
                language: "Python",
                stargazers_count: 0,
                forks_count: 0,
                updated_at: "2026-01-15T00:00:00.000Z",
            },
        ];
        return HttpResponse.json({ provider: "github", owner, repos, total: repos.length });
    }),

    http.post("*/api/v1/admin/credentials", async ({ request }) => {
        const body = (await request.json()) as Partial<MockCredential> | null;
        const created: MockCredential = {
            id: body?.id ?? `cred-${Date.now()}`,
            provider: body?.provider ?? "github",
            name: body?.name ?? "Credential",
            config: body?.config ?? {},
            created_at: body?.created_at ?? new Date().toISOString(),
        };
        MOCK_CREDENTIALS.push(created);
        return HttpResponse.json<MockCredential>(created);
    }),

    http.delete("*/api/v1/admin/credentials/:id", ({ params }) => {
        const credentialId = params.id as string;
        const next = MOCK_CREDENTIALS.filter((item) => item.id !== credentialId);
        MOCK_CREDENTIALS.splice(0, MOCK_CREDENTIALS.length, ...next);
        return HttpResponse.json({ deleted: true });
    }),

    http.post("*/api/v1/admin/credentials/test", () =>
        HttpResponse.json({ success: true, error: null, details: null }),
    ),

    http.get("*/api/v1/admin/sync-configs", () =>
        HttpResponse.json<MockSyncConfig[]>([...withPagerDutySyncConfigs(MOCK_SYNC_CONFIGS)]),
    ),

    http.get("*/api/v1/admin/integrations", () =>
        HttpResponse.json([
            {
                id: "integration-github-1",
                provider: "github",
                credential_id: "cred-github-1",
                name: "GitHub",
            },
        ]),
    ),

    http.get("*/api/v1/admin/integrations/:id/datasets", ({ params }) =>
        HttpResponse.json([
            {
                id: "dataset-work-items",
                integration_id: params.id as string,
                dataset_key: "work-items",
                is_enabled: true,
                unavailable_reason: "needs_attention:time_limit",
                unavailable_since: "2026-07-01T06:00:00.000Z",
                unavailable_last_seen_at: "2026-07-02T06:00:00.000Z",
            },
            {
                id: "dataset-git",
                integration_id: params.id as string,
                dataset_key: "git",
                is_enabled: true,
                unavailable_reason: null,
                unavailable_since: null,
                unavailable_last_seen_at: null,
            },
        ]),
    ),

    http.get("*/api/v1/admin/sync-configs/:id", ({ params }) => {
        const syncConfigId = params.id as string;
        const pagerDutyConfig = getPagerDutySyncConfig(syncConfigId);
        if (pagerDutyConfig) return HttpResponse.json<MockSyncConfig>(pagerDutyConfig);
        const syncConfig = MOCK_SYNC_CONFIGS.find((item) => item.id === syncConfigId);
        if (!syncConfig) {
            return HttpResponse.json({ detail: "Sync config not found" }, { status: 404 });
        }
        return HttpResponse.json<MockSyncConfig>(syncConfig);
    }),

    http.get("*/api/v1/admin/sync-configs/:id/repositories", ({ params }) => {
        const syncConfigId = params.id as string;
        const syncConfig =
            getPagerDutySyncConfig(syncConfigId) ??
            MOCK_SYNC_CONFIGS.find((item) => item.id === syncConfigId);
        if (!syncConfig) {
            return HttpResponse.json({ detail: "Sync config not found" }, { status: 404 });
        }
        const selection = MOCK_REPOSITORY_SELECTIONS.get(syncConfigId) ?? {
            owner: String(syncConfig.sync_options?.owner ?? ""),
            repos: [],
        };
        return HttpResponse.json({ ...selection, sync_all_repos: false });
    }),

    http.post("*/api/v1/admin/sync-configs", async ({ request }) => {
        const body = (await request.json()) as Partial<MockSyncConfig> | null;
        const created: MockSyncConfig = {
            id: body?.id ?? `sync-config-${Date.now()}`,
            provider: body?.provider ?? "github",
            name: body?.name ?? "Sync Config",
            enabled: body?.enabled ?? true,
            credential_id:
                (body as { credential_id?: string | null } | null)?.credential_id ?? null,
            sync_targets: (body as { sync_targets?: string[] } | null)?.sync_targets ?? [],
            sync_options:
                (body as { sync_options?: Record<string, unknown> } | null)?.sync_options ?? {},
            is_active: true,
            schedule_cron: null,
            timezone: null,
            initial_sync_depth: 30,
            last_sync_at: null,
            last_sync_success: null,
            last_sync_error: null,
            parent_id: null,
            created_at: body?.created_at ?? new Date().toISOString(),
            updated_at: body?.updated_at ?? new Date().toISOString(),
        };
        MOCK_SYNC_CONFIGS.push(created);
        return HttpResponse.json<MockSyncConfig>(created);
    }),

    http.post("*/api/v1/admin/sync-configs/batch", async ({ request }) => {
        const body = (await request.json()) as { repos?: string[]; provider?: string } | null;
        const repos = body?.repos ?? [];
        if (repos.length === 0 || repos.some((repo) => !repo.includes("/"))) {
            return HttpResponse.json(
                { detail: "Batch sync repo selections must use full names." },
                { status: 400 },
            );
        }
        const parentId = `sync-config-batch-${Date.now()}`;
        const owner = repos[0]?.split("/")[0] ?? "myorg";
        const parent: MockSyncConfig = {
            id: parentId,
            provider: body?.provider ?? "github",
            name: "Selected Repos",
            enabled: true,
            credential_id:
                (body as { credential_id?: string | null } | null)?.credential_id ?? null,
            sync_targets: (body as { sync_targets?: string[] } | null)?.sync_targets ?? [],
            sync_options: { owner },
            is_active: true,
            schedule_cron: null,
            timezone: null,
            initial_sync_depth: 30,
            last_sync_at: null,
            last_sync_success: null,
            last_sync_error: null,
            parent_id: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        };
        MOCK_SYNC_CONFIGS.push(parent);
        MOCK_REPOSITORY_SELECTIONS.set(parentId, { owner, repos });
        return HttpResponse.json({
            created: [],
            parent,
            count: repos.length,
        });
    }),

    http.put("*/api/v1/admin/sync-configs/:id/repositories", async ({ params, request }) => {
        const syncConfigId = params.id as string;
        const body = (await request.json()) as { owner?: string; repos?: string[] } | null;
        const syncConfig = MOCK_SYNC_CONFIGS.find((item) => item.id === syncConfigId);
        if (!syncConfig) {
            return HttpResponse.json({ detail: "Sync config not found" }, { status: 404 });
        }
        const owner = body?.owner ?? "myorg";
        const repos = body?.repos ?? [];
        MOCK_REPOSITORY_SELECTIONS.set(syncConfigId, { owner, repos });
        syncConfig.sync_options = { ...(syncConfig.sync_options ?? {}), owner };
        syncConfig.updated_at = new Date().toISOString();
        return HttpResponse.json({ owner, repos, sync_all_repos: false });
    }),

    http.patch("*/api/v1/admin/sync-configs/:id", async ({ params, request }) => {
        const syncConfigId = params.id as string;
        const body = (await request.json()) as Partial<MockSyncConfig> | null;
        const pagerDutyConfig = updatePagerDutySyncConfig(syncConfigId, body);
        if (pagerDutyConfig) return HttpResponse.json<MockSyncConfig>(pagerDutyConfig);
        const syncConfig = MOCK_SYNC_CONFIGS.find((item) => item.id === syncConfigId);
        if (!syncConfig) {
            return HttpResponse.json({ detail: "Sync config not found" }, { status: 404 });
        }
        if (body?.provider) {
            syncConfig.provider = body.provider;
        }
        if (body?.name) {
            syncConfig.name = body.name;
        }
        if (typeof body?.enabled === "boolean") {
            syncConfig.enabled = body.enabled;
        }
        syncConfig.updated_at = new Date().toISOString();
        return HttpResponse.json<MockSyncConfig>(syncConfig);
    }),

    http.delete("*/api/v1/admin/sync-configs/:id", ({ params }) => {
        const syncConfigId = params.id as string;
        const next = MOCK_SYNC_CONFIGS.filter((item) => item.id !== syncConfigId);
        MOCK_SYNC_CONFIGS.splice(0, MOCK_SYNC_CONFIGS.length, ...next);
        return HttpResponse.json({ deleted: true });
    }),

    http.post("*/api/v1/admin/sync-configs/:id/trigger", () =>
        HttpResponse.json({ status: "triggered" }),
    ),

    http.get("*/api/v1/admin/sync-configs/:id/jobs", ({ params }) => {
        if (params.id === "sync-config-edit-repos") {
            return HttpResponse.json(MOCK_SYNC_JOBS);
        }
        return HttpResponse.json([]);
    }),

    // ---- Customer Push (CHAOS-2690/2714) ----
    // No server-side `system` filter on the list endpoint — verified against
    // the real router (list_sources ignores query params entirely).

    http.get("*/api/v1/admin/customer-push/sources", () =>
        HttpResponse.json<MockCustomerPushSource[]>(MOCK_CUSTOMER_PUSH_SOURCES),
    ),

    http.post("*/api/v1/admin/customer-push/sources", async ({ request }) => {
        const body = (await request.json()) as Partial<MockCustomerPushSource> | null;
        const system = body?.system ?? "github";
        const instance = body?.instance ?? "";

        const ownershipMatch = MOCK_CUSTOMER_PUSH_SOURCES.find(
            (s) => s.system === system && s.instance === instance,
        );
        if (ownershipMatch) {
            // The seeded fixture source represents an existing customer-push
            // registration, so re-registering the same (system, instance)
            // hits the duplicate-registration 409, not the ownership one —
            // both real 409 paths are exercised across the two mocks below.
            return customerPushDuplicateRegistration(system, instance);
        }

        const created: MockCustomerPushSource = {
            // crypto.randomUUID, NOT Date.now(): two source-creating specs
            // in parallel CI workers collide on the millisecond, and the
            // find()-by-id lookups then resolve the WRONG source (wrong
            // overview heading; batch-detail source-scope guard 404s) --
            // the standing full-suite-only failure of the create-source
            // happy path since #737 (CHAOS-2695 follow-up fix).
            id: `cps-${crypto.randomUUID()}`,
            org_id: "org-e2e",
            system,
            instance,
            display_name: body?.display_name ?? null,
            mode: "customer_push",
            enabled: true,
            webhook_mode: "disabled",
            matched_integration_source_id: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            warnings: [],
        };
        MOCK_CUSTOMER_PUSH_SOURCES.push(created);
        return HttpResponse.json<MockCustomerPushSource>(created, { status: 201 });
    }),

    http.get("*/api/v1/admin/customer-push/sources/:id", ({ params }) => {
        const source = MOCK_CUSTOMER_PUSH_SOURCES.find((s) => s.id === params.id);
        if (!source) {
            return HttpResponse.json({ detail: "Source not found" }, { status: 404 });
        }
        return HttpResponse.json<MockCustomerPushSource>(source);
    }),

    http.patch("*/api/v1/admin/customer-push/sources/:id", async ({ params, request }) => {
        const source = MOCK_CUSTOMER_PUSH_SOURCES.find((s) => s.id === params.id);
        if (!source) {
            return HttpResponse.json({ detail: "Source not found" }, { status: 404 });
        }
        const body = (await request.json()) as {
            enabled?: boolean;
            display_name?: string | null;
            mode?: string;
            webhook_mode?: string;
        } | null;
        if (typeof body?.enabled === "boolean") source.enabled = body.enabled;
        if (body?.display_name !== undefined) source.display_name = body.display_name;
        source.updated_at = new Date().toISOString();
        return HttpResponse.json<MockCustomerPushSource>(source);
    }),

    http.get("*/api/v1/admin/customer-push/sources/:id/tokens", ({ params }) => {
        const tokens = MOCK_CUSTOMER_PUSH_TOKENS.filter((t) => t.source_id === params.id);
        return HttpResponse.json<MockCustomerPushToken[]>(tokens);
    }),

    // No `source_id` in the body — the real backend derives it from the URL path.
    http.post("*/api/v1/admin/customer-push/sources/:id/tokens", async ({ params, request }) => {
        const body = (await request.json()) as {
            name?: string;
            scopes?: string[];
            expires_at?: string | null;
        } | null;
        const tokenId = `cpt-${crypto.randomUUID()}`;
        const created: MockCustomerPushTokenCreateResponse = {
            id: tokenId,
            org_id: "org-e2e",
            name: body?.name ?? "Ingest token",
            source_id: params.id as string,
            scopes: body?.scopes ?? ["schema:read", "ingest:write", "ingest:status"],
            last_used_at: null,
            expires_at: body?.expires_at ?? null,
            revoked_at: null,
            created_at: new Date().toISOString(),
            token_prefix: `fcpush_${tokenId.slice(0, 4)}`,
            // Cryptographically secure even though this is mock/test-only data —
            // avoids CodeQL js/insecure-randomness flagging Math.random() as a
            // security-sensitive token generator (see CHAOS-2690 scanner triage).
            token: `fcpush_${crypto.randomUUID().replace(/-/g, "")}`,
        };
        // One-time-display contract (adversarial-review finding): the plaintext
        // `token` exists ONLY in the immediate POST response — the stored list
        // row must be the list-safe shape, or GET /tokens would re-serve the
        // secret after the reveal is dismissed.
        const { token: _createdSecret, ...createdListSafe } = created;
        void _createdSecret;
        MOCK_CUSTOMER_PUSH_TOKENS.push(createdListSafe);
        return HttpResponse.json<MockCustomerPushTokenCreateResponse>(created, { status: 201 });
    }),

    http.post("*/api/v1/admin/customer-push/tokens/:id/rotate", ({ params }) => {
        const token = MOCK_CUSTOMER_PUSH_TOKENS.find((t) => t.id === params.id);
        if (!token) {
            return HttpResponse.json({ detail: "Token not found" }, { status: 404 });
        }
        if (token.revoked_at) {
            return HttpResponse.json({ detail: "Token already revoked" }, { status: 400 });
        }
        // Hard cutover (verified: rotate_token revokes the old row and
        // mints a brand-new token id — no in-place rotation).
        token.revoked_at = new Date().toISOString();
        const newTokenId = `cpt-${crypto.randomUUID()}`;
        const rotated: MockCustomerPushTokenCreateResponse = {
            id: newTokenId,
            org_id: token.org_id,
            source_id: token.source_id,
            name: token.name,
            scopes: token.scopes,
            last_used_at: null,
            expires_at: token.expires_at,
            revoked_at: null,
            created_at: new Date().toISOString(),
            token_prefix: `fcpush_${newTokenId.slice(0, 4)}`,
            // See rationale on the create-token handler above.
            token: `fcpush_${crypto.randomUUID().replace(/-/g, "")}`,
        };
        // Same one-time-display contract as token creation: list store never
        // holds the plaintext.
        const { token: _rotatedSecret, ...rotatedListSafe } = rotated;
        void _rotatedSecret;
        MOCK_CUSTOMER_PUSH_TOKENS.push(rotatedListSafe);
        return HttpResponse.json<MockCustomerPushTokenCreateResponse>(rotated);
    }),

    http.post("*/api/v1/admin/customer-push/tokens/:id/revoke", ({ params }) => {
        const token = MOCK_CUSTOMER_PUSH_TOKENS.find((t) => t.id === params.id);
        if (!token) {
            return HttpResponse.json({ detail: "Token not found" }, { status: 404 });
        }
        token.revoked_at = token.revoked_at ?? new Date().toISOString();
        return HttpResponse.json<MockCustomerPushToken>(token);
    }),

    // Paginated envelope — verified: AdminBatchListResponse.
    http.get("*/api/v1/admin/customer-push/sources/:id/batches", ({ params, request }) => {
        const source = MOCK_CUSTOMER_PUSH_SOURCES.find((s) => s.id === params.id);
        if (!source) {
            return HttpResponse.json({ detail: "Source not found" }, { status: 404 });
        }

        const url = new URL(request.url);
        const status = url.searchParams.get("status");
        const producer = url.searchParams.get("producer");
        const limit = Number(url.searchParams.get("limit") ?? "50");
        const offset = Number(url.searchParams.get("offset") ?? "0");

        // Verified: the real router resolves source_id -> (system, instance)
        // then filters batches by those, not by a source_id FK.
        let filtered = MOCK_CUSTOMER_PUSH_BATCHES.filter(
            (b) => b.source_system === source.system && b.source_instance === source.instance,
        );
        if (status) filtered = filtered.filter((b) => b.status === status);
        if (producer) filtered = filtered.filter((b) => b.producer === producer);

        const items = filtered
            .slice(offset, offset + limit)
            .map(
                ({
                    ingestion_id,
                    status: batchStatus,
                    source_system,
                    source_instance,
                    producer: batchProducer,
                    items_received,
                    items_accepted,
                    items_rejected,
                    created_at,
                    completed_at,
                }) => ({
                    ingestion_id,
                    status: batchStatus,
                    source_system,
                    source_instance,
                    producer: batchProducer,
                    items_received,
                    items_accepted,
                    items_rejected,
                    created_at,
                    completed_at,
                }),
            );

        return HttpResponse.json({ items, total: filtered.length, limit, offset });
    }),

    http.get("*/api/v1/admin/customer-push/batches/:id", ({ params }) => {
        const batch = MOCK_CUSTOMER_PUSH_BATCHES.find((b) => b.ingestion_id === params.id);
        if (!batch) {
            return HttpResponse.json({ detail: "Batch not found" }, { status: 404 });
        }
        return HttpResponse.json<MockCustomerPushBatchDetail>(batch);
    }),

    // Verified: admin schemas endpoint returns camelCase (thin proxy over
    // the data-plane SCHEMA_VERSION/RECORD_KIND_MODELS), NOT the
    // {schemas:[...]} shape the original design doc sketched.
    http.get("*/api/v1/admin/customer-push/schemas", () =>
        HttpResponse.json({
            schemaVersions: ["external-ingest.v1"],
            recordKinds: [
                "repository.v1",
                "pull_request.v1",
                "review.v1",
                "commit.v1",
                "work_item.v1",
                "work_item_transition.v1",
                "work_item_dependency.v1",
                "team.v1",
                "identity.v1",
            ],
            limits: { maxRecordsPerBatch: 1000, maxBodyBytes: 10_000_000 },
        }),
    ),

    http.get("*/api/v1/admin/customer-push/schemas/:version", ({ params }) => {
        if (params.version !== "external-ingest.v1") {
            return HttpResponse.json(
                { detail: `Unknown schema version: '${params.version}'` },
                { status: 404 },
            );
        }
        return HttpResponse.json({
            schemaVersion: "external-ingest.v1",
            envelope: { type: "object" },
            recordKinds: { "repository.v1": { type: "object" } },
            limits: { maxRecordsPerBatch: 1000, maxBodyBytes: 10_000_000 },
        });
    }),

    // Mirrors the ops CHAOS-2695 endpoint's semantics (validate_source_payload
    // in api/admin/routers/customer_push.py): BatchEnvelope parses FIRST, so
    // a missing wrapper kind/externalId or empty records array is an
    // ENVELOPE-level failure (200 valid:false, items 0/0, code
    // "invalid_envelope") — per-record rejections only exist for envelopes
    // that parse. Per-kind payload validation here covers the required
    // fields of the kinds the console flows exercise (repository.v1,
    // work_item.v1) with the real vocabulary (missing_required_field,
    // "Field required", records[i].payload.<field>); other kinds pass
    // payload validation in the mock.
    http.post("*/api/v1/admin/customer-push/sources/:id/validate", async ({ request }) => {
        const body = (await request.json()) as {
            schemaVersion?: string;
            records?: Array<{
                kind?: string;
                externalId?: string;
                payload?: Record<string, unknown>;
            }>;
        } | null;
        const records = body?.records ?? [];

        const envelopeFailure = (path: string, message: string) =>
            HttpResponse.json({
                valid: false,
                items_accepted: 0,
                items_rejected: 0,
                errors: [
                    {
                        index: 0,
                        kind: "unknown",
                        external_id: null,
                        code: "invalid_envelope",
                        path,
                        message,
                    },
                ],
            });

        if (records.length === 0) {
            return envelopeFailure("records", "List should have at least 1 item");
        }
        const badWrapper = records.findIndex((r) => !r.kind || !r.externalId);
        if (badWrapper !== -1) {
            return envelopeFailure(
                `records.${badWrapper}.${records[badWrapper].kind ? "externalId" : "kind"}`,
                "Field required",
            );
        }

        const REQUIRED_PAYLOAD_FIELDS: Record<string, string[]> = {
            "repository.v1": ["externalId", "sourceSystem"],
            "work_item.v1": ["externalKey", "provider", "title", "status", "createdAt"],
        };
        const errors = records.flatMap((record, index) => {
            const required = REQUIRED_PAYLOAD_FIELDS[record.kind ?? ""];
            if (!required) return [];
            const payload = record.payload ?? {};
            return required
                .filter((field) => payload[field] === undefined)
                .map((field) => ({
                    index,
                    kind: record.kind,
                    external_id: record.externalId ?? null,
                    code: "missing_required_field",
                    path: `records[${index}].payload.${field}`,
                    message: "Field required",
                }));
        });
        const rejectedIndices = new Set(errors.map((e) => e.index));

        return HttpResponse.json({
            valid: errors.length === 0,
            items_accepted: records.length - rejectedIndices.size,
            items_rejected: rejectedIndices.size,
            errors,
        });
    }),

    http.get("*/api/v1/admin/teams", () => HttpResponse.json(MOCK_TEAMS)),

    http.post("*/api/v1/admin/teams", async ({ request }) => {
        const body = (await request.json()) as Partial<MockTeam> | null;
        const teamId = body?.team_id ?? `team-${Date.now()}`;
        const created: MockTeam = {
            id: teamId,
            team_id: teamId,
            name: body?.name ?? "Team",
            source: body?.source ?? "github",
            description: body?.description ?? null,
            repo_patterns: body?.repo_patterns ?? [],
            project_keys: body?.project_keys ?? [],
            extra_data: body?.extra_data ?? {},
            managed_fields: body?.managed_fields ?? [],
            sync_policy: body?.sync_policy ?? 0,
            flagged_changes: null,
            last_drift_sync_at: null,
            is_active: true,
            created_at: "2025-01-01T00:00:00Z",
            updated_at: "2025-01-01T00:00:00Z",
        };
        MOCK_TEAMS.push(created);
        return HttpResponse.json(created);
    }),

    http.delete("*/api/v1/admin/teams/:teamId", ({ params }) => {
        const index = MOCK_TEAMS.findIndex((team) => team.team_id === params.teamId);
        if (index === -1) return HttpResponse.json({ detail: "Team not found" }, { status: 404 });
        MOCK_TEAMS.splice(index, 1);
        return HttpResponse.json({ deleted: true });
    }),

    http.get("*/api/v1/admin/teams/pending-changes", () =>
        HttpResponse.json({ changes: [], total: 0 }),
    ),

    http.get("*/api/v1/admin/teams/discover", ({ request }) => {
        // provider=refused-token: the provider refused the stored credential (422 with served text)
        if (new URL(request.url).searchParams.get("provider") === "refused-token") {
            return HttpResponse.json(
                { detail: "SERVED-REFUSED-TOKEN-DETAIL provider said no" },
                { status: 422 },
            );
        }
        return HttpResponse.json({
            items: [
                {
                    team_id: "discovered-team",
                    name: "Auto-discovered",
                    source: "github",
                },
            ],
        });
    }),

    // One team by id (the edit page). After `pending-changes` and `discover`: the first match
    // wins, and those two are fixed paths under the same prefix.
    http.get("*/api/v1/admin/teams/:teamId", ({ params }) => {
        const teamId = decodedPathId(params.teamId);
        const team = MOCK_TEAMS.find((item) => item.team_id === teamId);
        return team
            ? HttpResponse.json(team)
            : HttpResponse.json({ detail: "Team not found" }, { status: 404 });
    }),

    http.get("*/api/v1/admin/identities", () => HttpResponse.json(MOCK_IDENTITIES)),

    http.get("*/api/v1/admin/identities/:identityId", ({ params }) => {
        const identityId = decodedPathId(params.identityId);
        const identity = MOCK_IDENTITIES.find((item) => item.canonical_id === identityId);
        return identity
            ? HttpResponse.json(identity)
            : HttpResponse.json({ detail: "Identity not found" }, { status: 404 });
    }),

    http.post("*/api/v1/admin/identities", async ({ request }) => {
        const body = (await request.json()) as Partial<MockIdentity> | null;
        const identityId = body?.id ?? body?.canonical_id ?? `identity-${Date.now()}`;
        const created: MockIdentity = {
            id: identityId,
            canonical_id: body?.canonical_id ?? identityId,
            display_name: body?.display_name ?? null,
            email: body?.email ?? null,
            provider_identities: body?.provider_identities ?? {},
            team_ids: body?.team_ids ?? [],
            is_active: true,
            created_at: "2025-01-01T00:00:00Z",
            updated_at: "2025-01-01T00:00:00Z",
            provider: body?.provider ?? "github",
            external_id: body?.external_id ?? `external-${Date.now()}`,
            user_id: body?.user_id ?? "e2e-user-1",
        };
        MOCK_IDENTITIES.push(created);
        return HttpResponse.json(created);
    }),

    // The real backend returns a bare User[] array (see src/lib/admin/types.ts
    // User + adminApi.users.list). A paginated envelope here previously made
    // /org/admin throw `users.filter is not a function` during RSC render.
    http.get("*/api/v1/admin/users", () =>
        HttpResponse.json([
            {
                id: "e2e-user-1",
                email: "test@example.com",
                username: "e2e-user",
                full_name: "E2E User",
                avatar_url: null,
                auth_provider: "local",
                is_active: true,
                is_verified: true,
                is_superuser: false,
                role: "owner",
                last_login_at: null,
                created_at: "2025-01-01T00:00:00Z",
                updated_at: "2025-01-01T00:00:00Z",
            },
        ]),
    ),

    http.post("*/api/v1/admin/users", async ({ request }) => {
        const body = (await request.json()) as { email?: string; full_name?: string };
        if (body.email === "taken@example.com") {
            return HttpResponse.json(
                { detail: "User with email taken@example.com already exists" },
                { status: 400 },
            );
        }
        return HttpResponse.json(
            {
                id: "e2e-user-new",
                email: body.email,
                username: null,
                full_name: body.full_name ?? null,
                avatar_url: null,
                auth_provider: "local",
                is_active: true,
                is_verified: false,
                is_superuser: false,
                last_login_at: null,
                created_at: "2025-01-01T00:00:00Z",
                updated_at: "2025-01-01T00:00:00Z",
            },
            { status: 201 },
        );
    }),

    http.post("*/api/v1/admin/orgs/:orgId/invites", async ({ request, params }) => {
        const body = (await request.json()) as { email?: string; role?: string };
        if (body.email === "taken@example.com") {
            return HttpResponse.json(
                { detail: { error: "invite_pending", message: "internal words" } },
                { status: 409 },
            );
        }
        return HttpResponse.json(
            {
                id: "e2e-invite-new",
                org_id: String(params.orgId),
                email: body.email,
                role: body.role,
                invited_by_id: "e2e-user-1",
                status: "pending",
                expires_at: "2025-02-01T00:00:00Z",
                accepted_at: null,
            },
            { status: 201 },
        );
    }),

    http.get("*/api/v1/admin/orgs/:orgId/members", ({ params }) =>
        HttpResponse.json([
            {
                id: "e2e-m-owner",
                org_id: String(params.orgId),
                user_id: "e2e-owner",
                user_name: "Grace Hopper",
                user_email: "grace@example.com",
                role: "owner",
                invited_by_id: null,
                joined_at: "2025-01-01T00:00:00Z",
                created_at: "2025-01-01T00:00:00Z",
                updated_at: "2025-01-01T00:00:00Z",
            },
            {
                id: "e2e-m-member",
                org_id: String(params.orgId),
                user_id: "e2e-member",
                user_name: "Ada Lovelace",
                user_email: "ada@example.com",
                role: "member",
                invited_by_id: null,
                joined_at: "2025-01-02T00:00:00Z",
                created_at: "2025-01-02T00:00:00Z",
                updated_at: "2025-01-02T00:00:00Z",
            },
        ]),
    ),

    http.get("*/api/v1/admin/orgs/:orgId", ({ params }) =>
        HttpResponse.json({
            id: String(params.orgId),
            slug: "e2e-org",
            name: "E2E Org",
            description: null,
            tier: "community",
            settings: {},
            is_active: true,
            created_at: "2025-01-01T00:00:00Z",
            updated_at: "2025-01-01T00:00:00Z",
        }),
    ),

    http.delete("*/api/v1/admin/orgs/:orgId/members/:userId", ({ params }) =>
        params.userId === "e2e-owner"
            ? HttpResponse.json(
                  { detail: { error: "last_owner", message: "internal words" } },
                  { status: 409 },
              )
            : new HttpResponse(null, { status: 204 }),
    ),

    http.post(
        "*/api/v1/admin/orgs/:orgId/transfer-ownership",
        () => new HttpResponse(null, { status: 204 }),
    ),

    http.get("*/api/v1/admin/settings/categories", () =>
        HttpResponse.json(["general", "security"]),
    ),

    http.get("*/api/v1/admin/impersonate/status", () =>
        HttpResponse.json({ is_impersonating: false, target_user_id: null }),
    ),
];
