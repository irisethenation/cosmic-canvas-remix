import { describe, expect, it } from "vitest";
import { isReservedMailboxName, isValidMailboxLocalPart, mailboxPasswordProblems } from "./onboarding";

describe("reserved mailbox names", () => {
  it.each(["admin", "support", "billing", "info", "sales", "postmaster", "abuse", "webmaster"])("rejects %s", name => {
    expect(isReservedMailboxName(name)).toBe(true);
  });
  it("ignores case and separators", () => {
    expect(isReservedMailboxName("Ad.Min")).toBe(true);
    expect(isReservedMailboxName("no-reply")).toBe(true);
  });
  it("allows an ordinary student name", () => {
    expect(isReservedMailboxName("jane.smith")).toBe(false);
    expect(isValidMailboxLocalPart("jane.smith")).toBe(true);
  });
});

describe("mailbox password strength", () => {
  it("accepts 12+ characters with upper, lower and a number", () => {
    expect(mailboxPasswordProblems("Orchard7Window", "jane.smith")).toEqual([]);
  });
  it("rejects a short password", () => {
    expect(mailboxPasswordProblems("Short7abc")).toContain("At least 12 characters");
  });
  it("rejects a password without a number or uppercase letter", () => {
    const problems = mailboxPasswordProblems("alllowercaseletters");
    expect(problems).toContain("An uppercase letter");
    expect(problems).toContain("A number");
  });
  it("rejects a password containing the mailbox name", () => {
    expect(mailboxPasswordProblems("Jane.Smith2026xx", "jane.smith")).toContain("Must not contain your mailbox name");
  });
});
