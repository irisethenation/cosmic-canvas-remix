import { describe, expect, it } from "vitest";
import {
  contributionState, paymentReadiness, purchaseStatusFor, transactionHadDiscount,
} from "../../supabase/functions/_shared/onboarding-rules";
import { onboardingSteps } from "./onboarding";

const agreements = [{ id: "tos" }, { id: "privacy" }, { id: "conduct" }];
const accepted = agreements.map(a => ({ agreement_id: a.id }));
const documents = [
  { id: "nda", version: 2, is_placeholder: false },
  { id: "policies", version: 1, is_placeholder: false },
];
const acknowledgments = [
  { document_id: "nda", document_version: 2 },
  { document_id: "policies", document_version: 1 },
];

describe("documents before payment", () => {
  it("allows payment once agreements are accepted and every document is signed", () => {
    expect(paymentReadiness({ agreements, accepted, documents, acknowledgments })).toEqual({ ready: true });
  });
  it("refuses payment while a site agreement is not accepted", () => {
    const r = paymentReadiness({ agreements, accepted: accepted.slice(0, 2), documents, acknowledgments });
    expect(r).toMatchObject({ ready: false, code: "agreements_required" });
  });
  it("refuses payment while a document is unsigned or signed at an old version", () => {
    expect(paymentReadiness({ agreements, accepted, documents, acknowledgments: acknowledgments.slice(0, 1) })).toMatchObject({ ready: false, code: "documents_required" });
    const old = [{ document_id: "nda", document_version: 1 }, acknowledgments[1]];
    expect(paymentReadiness({ agreements, accepted, documents, acknowledgments: old })).toMatchObject({ ready: false, code: "documents_required" });
  });
  it("refuses payment while a document is still a placeholder, or none exist", () => {
    const placeholder = [documents[0], { ...documents[1], is_placeholder: true }];
    expect(paymentReadiness({ agreements, accepted, documents: placeholder, acknowledgments })).toMatchObject({ ready: false, code: "documents_not_ready" });
    expect(paymentReadiness({ agreements, accepted, documents: [], acknowledgments: [] })).toMatchObject({ ready: false, code: "documents_not_ready" });
  });
});

describe("payments that arrive out of order", () => {
  const ready = { ready: true } as const;
  it("counts a payment as paid only with a confirmed email and signed documents", () => {
    expect(purchaseStatusFor({ emailConfirmed: true, readiness: ready })).toEqual({ status: "paid", reason: null });
  });
  it("holds a payment from an unconfirmed email for staff review", () => {
    expect(purchaseStatusFor({ emailConfirmed: false, readiness: ready }).status).toBe("needs_review");
  });
  it("holds a payment made before the documents were signed", () => {
    const readiness = paymentReadiness({ agreements, accepted, documents, acknowledgments: [] });
    expect(purchaseStatusFor({ emailConfirmed: true, readiness }).status).toBe("needs_review");
  });
});

describe("discount use", () => {
  it("is counted only when the transaction carries a discount amount", () => {
    expect(transactionHadDiscount({ details: { totals: { discount: "1490" } } })).toBe(true);
    expect(transactionHadDiscount({ details: { totals: { discount: "0" } } })).toBe(false);
    expect(transactionHadDiscount({ details: { totals: {} } })).toBe(false);
    expect(transactionHadDiscount(null)).toBe(false);
  });
});

describe("contribution step", () => {
  it("treats an approved scholarship as the contribution, a held payment as not paid", () => {
    expect(contributionState({ status: "paid", price_id: "scholarship" })).toBe("scholarship");
    expect(contributionState({ status: "paid", price_id: "agnotology_programme_once" })).toBe("paid");
    expect(contributionState({ status: "needs_review", price_id: "agnotology_programme_once" })).toBe("review");
    expect(contributionState({ status: "withdrawn", price_id: "scholarship" })).toBe("unpaid");
    expect(contributionState(null)).toBe("unpaid");
  });
  it("a scholarship does not skip documents, mailbox or access", () => {
    const steps = onboardingSteps({
      emailConfirmed: true, agreementsAccepted: true, documentsTotal: 2, documentsSignable: 2, documentsSigned: 0,
      paid: true, confirmingPayment: false, contribution: "scholarship", mailboxStatus: "Not requested", accessGranted: false,
    });
    expect(steps.map(s => s.done)).toEqual([true, false, true, false, false]);
    expect(steps[2].status).toBe("Scholarship approved");
  });
});
