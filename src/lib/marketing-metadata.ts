import type { Metadata } from "next";

const origin = "https://www.fullchaos.dev";
const siteName = "Full Chaos Dev Health";

// Only public, indexable pages belong here. The sitemap uses the same URLs as the previews.
const pages = {
    "/": {
        title: "Where is engineering work getting stuck?",
        description:
            "Trace delays from issues to pull requests and deployments. Explore a sample investigation and check the evidence without signing in.",
    },
    "/marketing": {
        title: "Engineering decisions",
        description:
            "Plan around team capacity, compare CI and review times, share review work and assess risky changes. Follow a sample release from ticket to rollout.",
    },
    "/marketing/context-fabric": {
        title: "Context Fabric",
        description:
            "Follow an issue through code review and deployment. See how Context Fabric connects the evidence and how to give your agent access via MCP.",
    },
    "/marketing/context-fabric/use-cases": {
        title: "Did it ship? A sample investigation",
        description:
            "Trace a checkout change from ticket to deployment. Switch the rollout evidence on and off to see what you can tell customers.",
    },
    "/marketing/vp-engineering": {
        title: "Capacity planning for engineering leaders",
        description:
            "Use recent throughput and the remaining backlog to estimate what the team can finish. Check where work waits before changing the plan.",
    },
    "/marketing/platform-devex": {
        title: "CI and review times for platform teams",
        description:
            "Compare build duration with time spent waiting for review. Check how current the data is before changing the pipeline.",
    },
    "/marketing/engineering-manager": {
        title: "Review queues for engineering managers",
        description:
            "Find reviews that need help, discuss the queue with your team and try a review rotation without ranking people.",
    },
    "/marketing/cto-architecture": {
        title: "Change risk for CTOs and architects",
        description:
            "Inspect churn, complexity and linked pull requests. Compare changes with the incident timeline to decide where to investigate.",
    },
    "/marketing/pricing": {
        title: "Pricing",
        description: "Compare Community, Team and Enterprise plans and hosting options.",
    },
    "/marketing/about": {
        title: "About",
        description:
            "Learn how Dev Health helps teams understand work patterns and delivery pressure without ranking people. Self-hosting available.",
    },
    "/marketing/privacy": {
        title: "Privacy policy",
        description:
            "Learn what information Full Chaos Dev Health collects, how it is used, and the choices available to customers and end users.",
    },
    "/marketing/security": {
        title: "Security",
        description:
            "See how Full Chaos Dev Health handles repository metadata, provider credentials and customer data deletion.",
    },
    "/marketing/terms": {
        title: "Terms of service",
        description:
            "Review the terms that govern access to the Full Chaos Dev Health website, hosted service and related offerings.",
    },
};

// Match the root URL that Next emits in canonical and Open Graph tags.
function canonicalUrl(path: string) {
    return path === "/" ? origin : origin + path;
}

export const marketingUrls = Object.keys(pages).map(canonicalUrl);

export function marketingMetadata(path: keyof typeof pages): Metadata {
    const { title, description } = pages[path];
    const canonical = canonicalUrl(path);
    // The root layout brands browser titles. Social titles need their own suffix.
    const preview = {
        title: title + " | " + siteName,
        description,
        images: [
            {
                url: origin + "/opengraph-image.png",
                width: 1200,
                height: 630,
                alt: "Dev Health — Engineering Effort Analytics",
            },
        ],
    };
    return {
        title,
        description,
        alternates: { canonical },
        openGraph: { ...preview, type: "website", siteName, url: canonical },
        twitter: { ...preview, card: "summary_large_image" },
    };
}
