import { describe, expect, it } from "vitest";
import { signIn, TestSetupError } from "./helpers";

describe("signIn", () => {
  it("signs in an address that the test bindings allow", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    expect(user.email).toBe("owner@example.com");
    expect(cookie).toContain("=");
  });

  it("refuses an address outside the bindings with a setup error that lists the allowed ones", async () => {
    const refused = signIn("stranger@nowhere.test");
    await expect(refused).rejects.toMatchObject({ name: "TestSetupError" });
    await expect(refused).rejects.toBeInstanceOf(TestSetupError);
    await expect(refused).rejects.toThrow(/stranger@nowhere\.test/);
    await expect(refused).rejects.toThrow(/setup error, not a test result/);
    await expect(refused).rejects.toThrow(/owner@example\.com/);
    await expect(refused).rejects.toThrow(/org\.example/);
    await expect(refused).rejects.toThrow(/admin@example\.com/);
  });
});
