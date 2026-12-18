import Link from "next/link";

import { LegalDocument, type LegalSection } from "@/components/shared/LegalDocument";
import { CTA_LABELS } from "@/lib/design/cta";
import { marketingMetadata } from "@/lib/marketing-metadata";

export const metadata = marketingMetadata("/marketing/security");

const sections: LegalSection[] = [
    {
        title: "When Dev Health stores source code",
        paragraphs: [
            "For connected GitHub and GitLab repositories, Files sync can read and store the contents of eligible files, including source code. A Git sync can include Files. Check which repositories and datasets your sync covers before connecting a provider.",
            "Local Git analysis reads a repository path on the machine running the analysis. Blame sync can store text from files in the working tree and individual lines with their authors and commits in the configured analytics database.",
            "For a self-hosted deployment, ask your administrator where that database runs, who can access it and which external services are connected.",
        ],
    },
    {
        title: "Other data a sync can collect",
        paragraphs: [
            "The hosted service uses the access you grant to connected providers. Depending on the provider, permissions and sync settings, records can include:",
        ],
        items: [
            "Repository names, identifiers, file paths and change statistics.",
            "Commit messages, authorship, pull requests, reviews, work items and comments.",
            "Builds, tests, deployments and incident records.",
            "Security and dependency alerts from authorized integrations.",
            "Cached analysis results and metrics derived from these records.",
        ],
    },
    {
        title: "Integration credentials",
        paragraphs: [
            "Dev Health can connect through a GitHub App, a GitHub personal access token or a GitLab access token. Jira and Linear use their own credentials. Dev Health encrypts credentials saved through its integration settings and looks them up by organization.",
            "Limit each integration to the repositories and permissions it needs. Review your provider’s access settings when the scope changes.",
        ],
    },
    {
        title: "Optional AI and agent access",
        paragraphs: [
            "When you use Ask Dev, the configured model provider may receive your question, prior messages, the scope of the investigation, relevant facts, links between records and information about gaps in the data.",
            "Access for authorized agents through the Model Context Protocol (MCP) is separate from Ask Dev chat access. Agents can receive investigation results and supporting evidence. Check the agent and model providers’ data policies before sharing sensitive information.",
            "Dev Health can retain conversation history. An expired conversation can disappear from view before the underlying records are removed. Cleanup depends on the deployment settings.",
        ],
    },
    {
        title: "How to revoke provider access",
        paragraphs: [
            "Revoke access at the provider. Check for other tokens or installations that can still reach the same repositories.",
        ],
        items: [
            "On GitHub, uninstall the GitHub App from the relevant account or organization, or revoke the personal access token used for the connection.",
            "On GitLab, revoke the access token used for the connection.",
            "Revoking a credential does not erase previously imported records. Contact your administrator about work already in progress and any stored data you want removed.",
        ],
    },
    {
        title: "Trial expiry and organization deletion",
        paragraphs: [
            "When a trial ends, access to paid features may change. Organization deletion is a separate process. If you need data removed, request deletion and ask for confirmation.",
            "Organization deletion covers stored integration credentials, sync settings, scheduled jobs and memberships. Analytics cleanup can require a retry. A suspended organization record can remain in the authentication system.",
        ],
    },
    {
        title: "Retention and backups",
        paragraphs: [
            "Retention depends on the type of record, deployment settings and applicable obligations. Backup copies may remain after data is removed from active systems. Ask your operator which backup retention schedule applies.",
            "For hosted data requests, security reviews or questions about backup expiry, contact support@fullchaos.studio. For self-hosted data, contact the administrator who operates your deployment.",
        ],
    },
];

export default function SecurityPage() {
    return (
        <>
            <LegalDocument
                eyebrow="Trust"
                title="Security and Repository Data Handling"
                summary="Check what Dev Health can read and store, how to revoke provider access and how to request data removal."
                lastUpdated="December 18, 2026"
                sections={sections}
            />
            <div className="mx-auto flex max-w-4xl flex-wrap gap-6 px-6 pb-16 text-sm text-(--accent-text)">
                <Link href="/marketing/privacy" className="underline underline-offset-4">
                    {CTA_LABELS.privacyPolicy}
                </Link>
                <Link href="/marketing/terms" className="underline underline-offset-4">
                    {CTA_LABELS.termsOfService}
                </Link>
            </div>
        </>
    );
}
