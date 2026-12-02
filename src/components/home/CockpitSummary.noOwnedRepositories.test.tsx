import { renderWithEvidenceDrawer as render } from "@/test/evidenceDrawer";
import { screen, within } from "@/test/utils";
import { describe, expect, it, vi } from "vitest";

import type { MetricFilter } from "@/lib/filters/types";
import type { CockpitSignal, HomeResponse } from "@/lib/types";

import { CockpitSummary } from "./CockpitSummary";

vi.mock("next/navigation", () => ({
    usePathname: () => "/dashboard",
    useSearchParams: () => new URLSearchParams(),
}));

const filters = {
    scope: { level: "team", ids: ["team-a"] },
    time: { range_days: 90, compare_days: 90 },
    who: {},
    what: {},
    why: {},
    how: {},
} as MetricFilter;

const signal: CockpitSignal = {
    id: "metric:review_latency",
    title: "Review Latency appears up",
    metric: "review_latency",
    current_value: "0.9 hours",
    prior_value: "0.1 hours",
    delta: "+1,041%",
    direction: "up",
    severity: "critical",
    confidence: "medium",
    affected_scope: "team-a",
    evidence_count: 7,
    why_it_matters: "w",
    recommended_action: "a",
    evidence_ref: "/e",
    category: "delivery",
};

const makeHome = (reason: string | null): HomeResponse => ({
    freshness: {
        last_ingested_at: null,
        sources: {},
        coverage: {
            repos_covered_pct: 0,
            prs_linked_to_issues_pct: 0,
            issues_with_cycle_states_pct: 0,
        },
    },
    deltas: [],
    summary: [],
    tiles: {},
    constraint: { title: "", claim: "", evidence: [], experiments: [] },
    events: [],
    health_state: { status: "at_risk", headline: "h", summary: "s" },
    signals: [signal],
    filter_empty_reason: reason,
});

// CHAOS-14756: a team that owns no repository gets the served reason; it is the hero state even
// when work-item signals are served beside it.
describe("CockpitSummary with team_owns_no_repository", () => {
    it("draws No owned repositories, not the top signal", () => {
        render(<CockpitSummary home={makeHome("team_owns_no_repository")} filters={filters} />);
        const hero = within(screen.getByTestId("cockpit-summary"));
        expect(hero.getByTestId("cockpit-filter-empty-reason")).toHaveTextContent(
            "No owned repositories",
        );
        expect(hero.queryByText("Review Latency appears up")).toBeNull();
    });

    it("control: a null reason keeps the top signal", () => {
        render(<CockpitSummary home={makeHome(null)} filters={filters} />);
        const hero = within(screen.getByTestId("cockpit-summary"));
        expect(hero.getByText("Review Latency appears up")).toBeInTheDocument();
        expect(hero.queryByTestId("cockpit-filter-empty-reason")).toBeNull();
    });

    it("control: a repository reason keeps the top signal", () => {
        render(<CockpitSummary home={makeHome("repository_not_in_team")} filters={filters} />);
        expect(screen.getByText("Review Latency appears up")).toBeInTheDocument();
    });
});
