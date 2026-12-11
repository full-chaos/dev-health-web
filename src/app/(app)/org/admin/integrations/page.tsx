import { AdminHeader } from "@/components/admin/AdminHeader";
import { ProvidersPage } from "@/components/admin/integrations/ProvidersPage";
import {
    AddProviderButton,
    ProvidersWizardProvider,
} from "@/components/admin/integrations/ProvidersWizardContext";
import type { ProviderRow } from "@/components/admin/integrations/ProviderTable";
import {
    getCanonicalIncidentIngestionEntitlement,
    listCredentials,
    listSyncConfigs,
} from "@/lib/admin/server";
import {
    CREDENTIAL_STATUS_PRIORITY,
    deriveCredentialStatus,
} from "@/components/admin/integrations/credentialStatus";
import { getAuthMethodLabel } from "@/components/admin/integrations/authMethod";
import type { ConnectionStatusType } from "@/components/admin/integrations/ConnectionStatus";
import type { Provider } from "@/lib/admin/types";
import { Notice } from "@/components/ui/Notice";
import { RetryButton } from "@/components/ui/RetryButton";
import { logger } from "@/lib/logger";

const GitHubIcon = () => (
    <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current text-(--foreground)">
        <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
    </svg>
);

const GitLabIcon = () => (
    <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current text-(--foreground)">
        <path d="M22.65 14.39L12 22.13 1.35 14.39a.84.84 0 0 1-.13-1.25.89.89 0 0 1 .1-.06L4.8 1.5a.71.71 0 0 1 .67-.48.72.72 0 0 1 .68.45L8.5 8.5h7l2.35-7.03a.72.72 0 0 1 .68-.45.71.71 0 0 1 .67.48l3.48 11.58a.86.86 0 0 1-.03 1.31z" />
    </svg>
);

const JiraIcon = () => (
    <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current text-(--foreground)">
        <path d="M11.53 2c0-1.1 0.9-2 2-2h8.94c1.1 0 2 0.9 2 2v8.94c0 1.1-0.9 2-2 2h-8.94c-1.1 0-2-0.9-2-2v-8.94zM11.53 13.53c0-1.1 0.9-2 2-2h8.94c1.1 0 2 0.9 2 2v8.94c0 1.1-0.9 2-2 2h-8.94c-1.1 0-2-0.9-2-2v-8.94zM0 13.53c0-1.1 0.9-2 2-2h8.94c1.1 0 2 0.9 2 2v8.94c0 1.1-0.9 2-2 2h-8.94c-1.1 0-2-0.9-2-2v-8.94z" />
    </svg>
);

const LinearIcon = () => (
    <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current text-(--foreground)">
        <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S16.627 0 12 0zm0 2.4c5.302 0 9.6 4.298 9.6 9.6 0 5.302-4.298 9.6-9.6 9.6-5.302 0-9.6-4.298-9.6-9.6 0-5.302 4.298-9.6 9.6-9.6zm-1.2 3.6v9.6h2.4V6h-2.4z" />
    </svg>
);

const LaunchDarklyIcon = () => (
    <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current text-(--foreground)">
        <path d="M11 3a1 1 0 0 1 1-1h1v20h-1a1 1 0 0 1-1-1V3Zm-6 7a1 1 0 0 1 1-1h3v6H6a1 1 0 0 1-1-1v-4Zm10 0h3a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-3v-6Z" />
    </svg>
);

const PagerDutyIcon = () => (
    // design-lint-disable-next-line no-orange-text -- provider logo, a graphic, not link text
    <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current text-(--accent)" aria-hidden="true">
        <path d="M4 3h8.4a5.6 5.6 0 1 1 0 11.2H8.2V21H4V3Zm4.2 3.8v3.6h4.2a1.8 1.8 0 1 0 0-3.6H8.2Z" />
    </svg>
);

const PROVIDER_META: Record<string, { name: string; description: string; icon: React.ReactNode }> =
    {
        github: {
            name: "GitHub",
            description: "Connect to GitHub to sync repositories, pull requests, and issues.",
            icon: <GitHubIcon />,
        },
        gitlab: {
            name: "GitLab",
            description: "Connect to GitLab to sync projects, merge requests, and issues.",
            icon: <GitLabIcon />,
        },
        jira: {
            name: "Jira",
            description: "Connect to Jira to sync issues, epics, and sprints.",
            icon: <JiraIcon />,
        },
        linear: {
            name: "Linear",
            description: "Connect to Linear to sync issues, cycles, and projects.",
            icon: <LinearIcon />,
        },
        launchdarkly: {
            name: "LaunchDarkly",
            description:
                "Connect to LaunchDarkly to sync feature flag definitions and rollout signals.",
            icon: <LaunchDarklyIcon />,
        },
        pagerduty: {
            name: "PagerDuty",
            description:
                "Connect PagerDuty to sync operational services, incidents, and on-call data.",
            icon: <PagerDutyIcon />,
        },
    };

export default async function IntegrationsPage() {
    const [credentialsResult, syncConfigsResult, incidentEntitlementResult] = await Promise.all([
        listCredentials(),
        listSyncConfigs(),
        getCanonicalIncidentIngestionEntitlement(),
    ]);
    const credentials = credentialsResult.data ?? [];
    const syncConfigs = syncConfigsResult.data ?? [];
    const canCreatePagerDuty = incidentEntitlementResult.data?.enabled === true;

    const getStatus = (providerId: string): ConnectionStatusType => {
        const creds = credentials.filter((c) => c.provider === providerId);
        if (creds.length === 0) return "not_configured";
        const statuses = new Set(creds.map(deriveCredentialStatus));
        return CREDENTIAL_STATUS_PRIORITY.find((status) => statuses.has(status)) ?? "inactive";
    };

    const providers: ProviderRow[] = Object.entries(PROVIDER_META)
        .filter(
            ([id]) =>
                id !== "pagerduty" ||
                canCreatePagerDuty ||
                credentials.some((credential) => credential.provider === id) ||
                syncConfigs.some((config) => config.provider === id),
        )
        .map(([id, meta]) => {
            const providerCredentials = credentials.filter((c) => c.provider === id);
            const lastTestedAt =
                providerCredentials
                    .map((c) => c.last_test_at)
                    .filter((v): v is string => v !== null)
                    .sort()
                    .at(-1) ?? null;
            const syncConfigCount = syncConfigs.filter(
                (sc) =>
                    sc.credential_id !== null &&
                    providerCredentials.some((c) => c.id === sc.credential_id),
            ).length;
            const authMethods = new Set(
                providerCredentials.map((c) => getAuthMethodLabel(id as Provider, c)),
            );

            return {
                id: id as Provider,
                name: meta.name,
                description: meta.description,
                icon: meta.icon,
                status: getStatus(id),
                credentialCount: providerCredentials.length,
                singleCredentialName:
                    providerCredentials.length === 1 ? providerCredentials[0].name : null,
                authMethodLabel: authMethods.size === 1 ? [...authMethods][0] : null,
                lastTestedAt,
                syncConfigCount,
            };
        });

    // The backend text goes to the server log, never to the page (A11: one plain sentence + Retry).
    if (credentialsResult.error) {
        logger.error({ err: credentialsResult.error }, "Failed to load credentials");
    }

    return (
        <ProvidersWizardProvider>
            <div className="space-y-6">
                <AdminHeader
                    title="Connections"
                    description="Manage connections to external tools and services."
                >
                    <AddProviderButton />
                </AdminHeader>
                <ProvidersPage
                    canCreatePagerDuty={canCreatePagerDuty}
                    providers={providers}
                    credentials={credentials}
                    notice={
                        credentialsResult.error ? (
                            <Notice variant="danger" live={false} action={<RetryButton />}>
                                Providers could not be loaded. Retry, or check again in a moment.
                            </Notice>
                        ) : null
                    }
                />
            </div>
        </ProvidersWizardProvider>
    );
}
