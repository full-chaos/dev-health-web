import Image from "next/image";
import Link from "next/link";
import { AuthHeaderLinks } from "@/components/auth/AuthHeaderLinks";
import { SessionProvider } from "@/components/auth/SessionProvider";
import fcLogo from "@/assets/fc-logo.svg";
import { SelfHostingBadge, LicenseLink } from "@/components/marketing/SelfHosting";
import { CTA_LABELS } from "@/lib/design/cta";
import { Toaster } from "sonner";

export default function AuthLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <SessionProvider>
            <nav className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-3 py-4 md:p-6">
                <div className="flex items-center gap-3">
                    <Link
                        href="/"
                        className="flex items-center"
                        aria-label={CTA_LABELS.devHealthHome}
                    >
                        <Image
                            src={fcLogo}
                            alt="Full Chaos Dev Health logo"
                            width={41}
                            height={40}
                            className="mr-2 h-10 w-auto"
                        />
                        <div className="flex flex-col">
                            <span className="text-lg font-semibold leading-tight tracking-tight">
                                Full Chaos
                            </span>
                            <span className="text-xs font-semibold tracking-tight text-(--ink-muted)">
                                Dev Health
                            </span>
                        </div>
                    </Link>
                    <SelfHostingBadge />
                </div>
                <div className="flex flex-wrap items-center gap-4">
                    <Link
                        href="/marketing/pricing"
                        className="text-sm text-(--ink-muted) transition hover:text-foreground"
                    >
                        {CTA_LABELS.pricing}
                    </Link>
                    <AuthHeaderLinks />
                </div>
            </nav>
            <main>{children}</main>
            <footer className="p-4 text-center lg:hidden">
                <LicenseLink />
            </footer>
            <Toaster
                containerAriaLabel="Notifications"
                position="top-right"
                richColors={false}
                offset={{
                    top: "var(--toast-offset-top)",
                    right: "var(--toast-offset-inline)",
                }}
                mobileOffset={{
                    top: "var(--toast-offset-top)",
                    left: "var(--toast-offset-inline)",
                    right: "var(--toast-offset-inline)",
                }}
            />
        </SessionProvider>
    );
}
