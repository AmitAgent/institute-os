import { describe, expect, it, vi } from "vitest";
import {
  createDevMailer,
  createMailerForEnv,
  createUnconfiguredMailer,
} from "@/modules/identity-access/mailer";

const mail = {
  to: "owner@example.in",
  name: "Owner",
  resetUrl: "https://x.example/api/auth/reset-password/SECRET-TOKEN",
};

describe("mailers", () => {
  it("the dev mailer prints the link locally", async () => {
    const log = vi.fn();
    await createDevMailer(log).sendPasswordReset(mail);
    expect(log.mock.calls[0]![0]).toContain("SECRET-TOKEN");
  });

  it("the unconfigured mailer never logs the token or the address", async () => {
    const log = vi.fn();
    await createUnconfiguredMailer(log).sendPasswordReset(mail);
    const output = log.mock.calls.flat().join(" ");
    expect(output).not.toContain("SECRET-TOKEN");
    expect(output).not.toContain("owner@example.in");
  });

  it("only local and test get the dev mailer", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await createMailerForEnv("production").sendPasswordReset(mail);
    await createMailerForEnv("staging").sendPasswordReset(mail);
    expect(spy).not.toHaveBeenCalled();
    await createMailerForEnv("local").sendPasswordReset(mail);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    warn.mockRestore();
  });
});
