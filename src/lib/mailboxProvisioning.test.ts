import { describe, expect, it } from "vitest";
import {
  ADDRESS_TAKEN_MESSAGE, EMAIL_NOT_CONFIRMED_MESSAGE, NOT_CONNECTED_NOTE,
  buildSignedRequest, hasPaidPurchaseIn, hmacSha256Hex, idempotencyKeyFor, onboardingGate,
  provisionViaProxy, proxyConfig, resolveMailboxDomain, signingString,
  type ProxyAnswer, type ProxyCall,
} from "../../supabase/functions/_shared/mailbox-provisioning";
import { onboardingSteps } from "./onboarding";

const RECORD = "11111111-2222-3333-4444-555555555555";
const SECRET = "test-secret-not-real";
const PAYLOAD = { local_part: "jane.smith", domain: "students.example.test", display_name: "Jane Smith", entitlement: "academy", order_ref: RECORD };

describe("request signing", () => {
  it("builds the signing string as ts.METHOD.path.key.body", () => {
    expect(signingString("1766400000", "post", "/v1/mailboxes", `academy-${RECORD}`, JSON.stringify(PAYLOAD))).toBe(
      `1766400000.POST./v1/mailboxes.academy-${RECORD}.{"local_part":"jane.smith","domain":"students.example.test","display_name":"Jane Smith","entitlement":"academy","order_ref":"${RECORD}"}`,
    );
    expect(signingString("1766400000", "GET", "/v1/health", undefined, "")).toBe("1766400000.GET./v1/health..");
  });

  it("matches the fixed signature vectors", async () => {
    const post = await buildSignedRequest(SECRET, { method: "POST", path: "/v1/mailboxes", payload: PAYLOAD, idempotencyKey: idempotencyKeyFor(RECORD), nowMs: 1766400000_000 });
    expect(post.headers["X-BTO-Timestamp"]).toBe("1766400000");
    expect(post.headers["X-BTO-Signature"]).toBe("a8e992f854b893d507c7f1c50cf60ad01fdf37d7efa1b6bcba5975aa22d6a286");
    expect(post.headers["Idempotency-Key"]).toBe(`academy-${RECORD}`);
    expect(post.headers["Content-Type"]).toBe("application/json");
    expect(post.body).toBe(JSON.stringify(PAYLOAD)); // the body sent is the body signed

    const get = await buildSignedRequest(SECRET, { method: "GET", path: "/v1/health", nowMs: 1766400000_999 });
    expect(get.body).toBe("");
    expect(get.headers["X-BTO-Signature"]).toBe("61aae7bab55998a27aa548530dbe9b109319b9915ad6c233dced108d7fb443b1");
    expect(get.headers["Idempotency-Key"]).toBeUndefined();
    expect(await hmacSha256Hex(SECRET, "1766400000.GET./v1/health..")).toBe(get.headers["X-BTO-Signature"]);
  });

  it("is only connected with an https address and a secret", () => {
    expect(proxyConfig("https://prov.example.test/", "s")).toEqual({ baseUrl: "https://prov.example.test", secret: "s" });
    expect(proxyConfig("http://prov.example.test", "s")).toBeNull();
    expect(proxyConfig("https://prov.example.test", undefined)).toBeNull();
    expect(proxyConfig(undefined, "s")).toBeNull();
    expect(NOT_CONNECTED_NOTE).toBe("Waiting for mail service connection: add BTO_PROV_URL and BTO_PROV_HMAC_SECRET to project secrets, then use Retry provisioning.");
  });
});

describe("test-domain guard", () => {
  const sandbox = (testDomain?: string, allowedDomains?: string) => resolveMailboxDomain({ environment: "sandbox", requestedDomain: "beneficialtitleowner.com", testDomain, allowedDomains });

  it("refuses live brand domains in sandbox, even when listed as allowed", () => {
    expect(sandbox("beneficialtitleowner.com", "beneficialtitleowner.com").ok).toBe(false);
    expect(sandbox("BeneficialTitleOwner.co.uk", "beneficialtitleowner.co.uk").ok).toBe(false);
  });
  it("refuses a test domain that is missing or not in the allowed list", () => {
    expect(sandbox(undefined, "students.example.test").ok).toBe(false);
    expect(sandbox("students.example.test", "other.example.test").ok).toBe(false);
    expect(sandbox("students.example.test", undefined).ok).toBe(false);
  });
  it("always uses the test domain in sandbox, whatever the student asked for", () => {
    expect(sandbox("students.example.test", "other.example.test, Students.Example.Test")).toEqual({ ok: true, domain: "students.example.test" });
  });
  it("uses only the brand domains when live", () => {
    expect(resolveMailboxDomain({ environment: "live", requestedDomain: "beneficialtitleowner.co.uk" })).toEqual({ ok: true, domain: "beneficialtitleowner.co.uk" });
    expect(resolveMailboxDomain({ environment: "live", requestedDomain: "students.example.test", testDomain: "students.example.test", allowedDomains: "students.example.test" }).ok).toBe(false);
  });
});

describe("gates for checkout and mailbox", () => {
  const confirmed = { email_confirmed_at: "2026-12-22T10:00:00Z" };
  const sandboxPaid = [{ status: "paid", environment: "sandbox" }];

  it("refuses checkout for an unconfirmed email", () => {
    expect(onboardingGate({ email_confirmed_at: null })).toEqual({ status: 403, error: EMAIL_NOT_CONFIRMED_MESSAGE, code: "email_not_confirmed" });
    expect(onboardingGate(null)?.status).toBe(401);
    expect(onboardingGate(confirmed)).toBeNull();
  });
  it("refuses a mailbox for an unconfirmed email even when paid", () => {
    expect(onboardingGate({}, { paidIn: { purchases: sandboxPaid, environment: "sandbox" } })?.code).toBe("email_not_confirmed");
  });
  it("only counts a purchase in the environment it was recorded in", () => {
    expect(hasPaidPurchaseIn(sandboxPaid, "sandbox")).toBe(true);
    expect(hasPaidPurchaseIn(sandboxPaid, "live")).toBe(false);
    expect(hasPaidPurchaseIn([{ status: "refunded", environment: "live" }], "live")).toBe(false);
    expect(onboardingGate(confirmed, { paidIn: { purchases: sandboxPaid, environment: "live" } })?.code).toBe("payment_required");
    expect(onboardingGate(confirmed, { paidIn: { purchases: sandboxPaid, environment: "sandbox" } })).toBeNull();
  });
});

describe("provisioning through the proxy", () => {
  const input = { recordId: RECORD, localPart: "jane.smith", domain: "students.example.test", displayName: "Jane Smith", password: "Orchard7Window" };
  const address = "jane.smith@students.example.test";

  function fakeProxy(answers: Record<string, ProxyAnswer | ((n: number) => ProxyAnswer)>) {
    const calls: { path: string; payload: unknown; key?: string }[] = [];
    const call: ProxyCall = async (_method, path, payload, key) => {
      calls.push({ path, payload, key });
      const answer = answers[path];
      return typeof answer === "function" ? answer(calls.filter(c => c.path === path).length) : answer;
    };
    return { call, calls };
  }

  it("is Active only after create and password are both confirmed", async () => {
    const { call, calls } = fakeProxy({
      "/v1/mailboxes/availability": { ok: true, data: { address, available: true } },
      "/v1/mailboxes": { ok: true, data: { mailbox: "Jane.Smith@Students.Example.Test", created: true } },
      "/v1/mailboxes/password": { ok: true, data: { password_set: true } },
    });
    expect(await provisionViaProxy(call, input)).toEqual({ status: "Active", note: null });
    expect(calls.map(c => c.path)).toEqual(["/v1/mailboxes/availability", "/v1/mailboxes", "/v1/mailboxes/password"]);
    expect(calls[1].payload).toEqual({ local_part: "jane.smith", domain: "students.example.test", display_name: "Jane Smith", entitlement: "academy", order_ref: RECORD });
    expect(calls[2].payload).toEqual({ mailbox: address, password: "Orchard7Window" });
  });

  it("retries with the same key for the same record and accepts created=false", async () => {
    const { call, calls } = fakeProxy({
      "/v1/mailboxes/availability": n => ({ ok: true, data: { address, available: n === 1 } }),
      "/v1/mailboxes": n => (n === 1 ? { ok: false, code: "timeout" } : { ok: true, data: { mailbox: address, created: false } }),
      "/v1/mailboxes/password": { ok: true, data: { password_set: true } },
    });
    const first = await provisionViaProxy(call, input);
    expect(first.status).toBe("Requested"); // retryable, never Active
    expect(first.note).toBe("The mail service did not answer in time.");
    expect((await provisionViaProxy(call, input)).status).toBe("Active");
    const keys = calls.filter(c => c.path === "/v1/mailboxes").map(c => c.key);
    expect(keys).toEqual([`academy-${RECORD}`, `academy-${RECORD}`]);
    expect(idempotencyKeyFor("other-record")).not.toBe(keys[0]);
  });

  it("marks address_taken as Failed and asks for another address", async () => {
    const { call, calls } = fakeProxy({
      "/v1/mailboxes/availability": { ok: true, data: { address, available: false } },
      "/v1/mailboxes": { ok: false, code: "address_taken" },
    });
    expect(await provisionViaProxy(call, input)).toEqual({ status: "Failed", note: ADDRESS_TAKEN_MESSAGE, taken: true });
    expect(ADDRESS_TAKEN_MESSAGE).toBe("That address is already in use. Please choose another.");
    expect(calls.some(c => c.path === "/v1/mailboxes/password")).toBe(false);
  });

  it("stays Requested when the proxy returns a different mailbox or an unknown error", async () => {
    const wrong = fakeProxy({
      "/v1/mailboxes/availability": { ok: true, data: { available: true } },
      "/v1/mailboxes": { ok: true, data: { mailbox: "someone.else@students.example.test", created: true } },
    });
    expect((await provisionViaProxy(wrong.call, input)).status).toBe("Requested");
    const down = fakeProxy({ "/v1/mailboxes/availability": { ok: false, code: "unreachable" } });
    expect(await provisionViaProxy(down.call, input)).toEqual({ status: "Requested", note: "The mail service could not be reached." });
    expect(down.calls).toHaveLength(1);
  });

  it("waits for the student's password after a staff retry, without inventing one", async () => {
    const { call, calls } = fakeProxy({
      "/v1/mailboxes/availability": { ok: true, data: { available: true } },
      "/v1/mailboxes": { ok: true, data: { mailbox: address, created: true } },
    });
    const outcome = await provisionViaProxy(call, { ...input, password: undefined });
    expect(outcome.status).toBe("Awaiting password");
    expect(calls.some(c => c.path === "/v1/mailboxes/password")).toBe(false);
  });
});

describe("numbered onboarding steps", () => {
  const base = { emailConfirmed: true, agreementsAccepted: true, documentsTotal: 2, documentsSignable: 2, documentsSigned: 2, paid: false, confirmingPayment: false, mailboxStatus: "Not requested", accessGranted: false };
  it("lists the five steps in order", () => {
    expect(onboardingSteps(base).map(s => s.label)).toEqual([
      "Account and email confirmed", "Documents signed", "Contribution paid (£149, Paddle)", "Mailbox active", "Course and vault access granted",
    ]);
  });
  it("shows the payment as confirming, never as paid, until the record exists", () => {
    const step = onboardingSteps({ ...base, confirmingPayment: true })[2];
    expect(step).toMatchObject({ status: "Confirming your payment…", done: false });
    expect(onboardingSteps({ ...base, paid: true })[2].done).toBe(true);
  });
  it("does not count placeholder documents as signed", () => {
    expect(onboardingSteps({ ...base, documentsSignable: 0, documentsSigned: 0 })[1]).toMatchObject({ status: "Waiting for approved wording", done: false });
  });
});
