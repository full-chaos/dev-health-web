import Link from "next/link";
import { CTA_LABELS } from "@/lib/design/cta";
import { marketingMetadata } from "@/lib/marketing-metadata";
import { LegalDocument, type LegalSection } from "@/components/shared/LegalDocument";

export const metadata = marketingMetadata("/marketing/privacy");

const sections: LegalSection[] = [
    {
        title: "Overview",
        paragraphs: [
            "This Privacy Policy explains how Full Chaos Studios, the team behind Full Chaos Dev Health, collects, uses, and protects information when you visit our website, create an account, start a trial, or use the hosted Full Chaos Dev Health service.",
            "If your organization self-hosts Full Chaos Dev Health, that organization controls its own deployment and data practices, and this policy applies only to information we handle for our own website and hosted service.",
        ],
    },
    {
        title: "Information we collect",
        paragraphs: [
            "We collect information you provide directly, information generated through your use of the service, and technical data required to operate and secure the platform.",
        ],
        items: [
            "Account and profile details, such as your name, work email address, password hash, organization name, and billing or subscription contacts.",
            "Workspace and integration data, including repository names, pull requests, reviews, commits, work-item metadata and descriptions, deployment events, and related operational analytics imported from tools you connect.",
            "Product usage and diagnostic data, such as browser type, device identifiers, normalized route patterns, feature usage, filter counts, chart actions, session duration, timestamps, logs, error digests, and performance telemetry.",
            "Communications you send to us, including support requests, feedback, and sales or partnership inquiries.",
        ],
    },
    {
        title: "Connected tools and repository data",
        paragraphs: [
            "We use records from connected tools to link work items to code changes and report on engineering activity. The information available depends on the permissions you grant and the sync options your organization selects.",
            "When enabled, Files sync for GitHub or GitLab can store eligible file contents, including source code. For local Git analysis, blame can store lines of text from the working tree along with file paths, commit references and author information.",
            "You can review or revoke access with the provider. Disconnecting a tool does not by itself erase records already imported.",
        ],
    },
    {
        title: "Product telemetry",
        paragraphs: [
            "We use first-party product events to count feature use and understand how people navigate Dev Health. In the app, events can include a timestamp, a page pattern, a feature identifier, counts and a session identifier.",
            "In-app events can use a pseudonymous user identifier to link activity across visits. The app may generate the identifier or derive it by hashing a user ID. Events can also include a hashed organization ID. After a social signup, the browser can store a marker based on a hashed user ID in local storage and a first-party cookie to avoid counting the signup twice.",
            "When aggregate counters are enabled on public pages, we count steps such as opening the sample investigation. The measurement uses a predefined action name and excludes user, session or organization IDs, URLs and free text. To avoid double counting, the browser keeps flags and a timestamp in each tab. The flags reset on the next action after 30 minutes of inactivity. While signed out, you can opt out of public counters by enabling Do Not Track or Global Privacy Control in a browser that supports either signal.",
            "Product telemetry events exclude names, email addresses, raw user and organization IDs, raw URLs, query strings, free-form text, source code, stack traces and detailed error messages. These exclusions apply to the event fields only. Account records, connected tools, support messages, operational logs and conversations serve separate purposes.",
            "While signed in, open Settings, choose Preferences and set Product telemetry to Disabled. Your browser saves this local opt-out. After you sign out, public counters still respect the saved preference in that browser. The app also respects the browser’s Do Not Track signal. Operators can disable product telemetry for a deployment.",
        ],
    },
    {
        title: "Optional AI and agents",
        paragraphs: [
            "When you use an AI investigation, Dev Health may send your question, earlier messages, the requested scope and relevant facts to the configured model provider. Those facts can include relationships between work items and information about source coverage. The model uses this context to interpret the question and help explain the evidence.",
            "Chat and agent access have separate permissions. An authorized agent can receive investigation results and supporting evidence. Your organization’s settings determine which AI features and model providers are available. Ask your administrator about these settings before sharing sensitive information.",
        ],
    },
    {
        title: "How we use information",
        paragraphs: [
            "We use information to provide the service you request, maintain the security and reliability of the platform, improve the product, communicate with you, and comply with legal obligations.",
        ],
        items: [
            "Authenticate users, administer accounts, and provision organizations or trials.",
            "Import, process, and present analytics related to engineering flow, investment mix, quality, and developer health.",
            "Detect abuse, investigate incidents, prevent fraud, and monitor system performance.",
            "Respond to support requests, send transactional notices, and share important service updates.",
            "Analyze product usage so we can improve features, documentation, onboarding, and pricing.",
        ],
    },
    {
        title: "How we share information",
        paragraphs: [
            "We do not sell personal information. We share information only when necessary to run the service, comply with the law, or support a corporate transaction.",
        ],
        items: [
            "Service providers that support hosting, authentication, billing, analytics, customer support, and security operations.",
            "Third-party services you choose to connect, subject to the permissions and data you authorize through those integrations.",
            "Advisors, auditors, regulators, or law enforcement when disclosure is required by law or reasonably necessary to protect rights, safety, or the integrity of the service.",
            "A successor entity in connection with a merger, acquisition, financing, or sale of all or part of our business, subject to appropriate confidentiality obligations.",
        ],
    },
    {
        title: "Data retention",
        paragraphs: [
            "We retain information for as long as needed to provide the service, honor contractual commitments, resolve disputes, enforce our agreements, and satisfy legal or accounting requirements.",
            "Retention periods vary depending on the type of data, your subscription status, the settings available in your workspace, and whether we are required to preserve information for security or compliance reasons.",
            "Conversation history, agent activity and operational records can have different retention periods. Where chat history is available, you can delete a conversation from History. Contact us about retention or removal of related records.",
        ],
    },
    {
        title: "Security",
        paragraphs: [
            "We use administrative, technical, and organizational safeguards designed to protect information from unauthorized access, loss, misuse, or alteration. No system is perfectly secure, so we cannot guarantee absolute security.",
            "You are responsible for maintaining the confidentiality of your credentials and for using the service in a manner consistent with your own security requirements.",
        ],
    },
    {
        title: "Your choices and rights",
        paragraphs: [
            "Depending on your location and relationship to Full Chaos Dev Health, you may have rights to access, correct, delete, or export your personal information, and to object to or restrict certain processing.",
            "You may also update account information in the product, disconnect integrations, or close your account. We may need to retain some information where required for legitimate business or legal purposes.",
        ],
    },
    {
        title: "International transfers",
        paragraphs: [
            "Full Chaos Dev Health may process information in countries other than the one where you live or work. When we transfer personal information across borders, we use appropriate safeguards as required by applicable law.",
        ],
    },
    {
        title: "Changes to this policy",
        paragraphs: [
            "We may update this Privacy Policy from time to time to reflect product changes, legal developments, or operational requirements. When we make material changes, we will update the date above and, when appropriate, provide additional notice through the service or by email.",
        ],
    },
    {
        title: "Contact",
        paragraphs: [
            "Questions about this Privacy Policy or our privacy practices can be sent to support@fullchaos.studio, or through the Full Chaos Dev Health project contact channels published on our website or GitHub repository.",
        ],
    },
];

export default function PrivacyPage() {
    return (
        <>
            <LegalDocument
                eyebrow="Legal"
                title="Privacy Policy"
                summary="How Full Chaos Dev Health collects, uses, shares, and safeguards information for our website and hosted service."
                lastUpdated="December 19, 2026"
                sections={sections}
            />
            <div className="mx-auto -mt-12 flex max-w-4xl flex-wrap gap-x-6 gap-y-4 px-6 pb-20 text-sm font-semibold text-(--accent-2)">
                <Link href="/marketing/security" className="underline underline-offset-4">
                    {CTA_LABELS.securityAndDataHandling}
                </Link>
                <a href="mailto:support@fullchaos.studio" className="underline underline-offset-4">
                    {CTA_LABELS.contactTheTeam}
                </a>
            </div>
        </>
    );
}
