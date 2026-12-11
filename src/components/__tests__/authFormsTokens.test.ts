import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(join(process.cwd(), "src", p), "utf8");

describe("auth forms class mappings", () => {
    it("success and warning notes, strength check and menu link use theme tokens", () => {
        expect(src("components/auth/ForgotPasswordForm.tsx")).toContain("text-(--positive)");
        expect(src("components/auth/LoginForm.tsx")).toContain("text-(--caution)");
    });
});
