import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import PrivacyPage from "./page";

it("explains the self-hosted policy scope without making a licensing claim", () => {
    render(<PrivacyPage />);
    expect(screen.queryByText(/open[- ]source software/i)).toBeNull();
    expect(
        screen.getByText(/^If your organization self-hosts Full Chaos Dev Health/),
    ).toHaveTextContent(
        "that organization controls its own deployment and data practices, and this policy applies only to information we handle for our own website and hosted service.",
    );
});
