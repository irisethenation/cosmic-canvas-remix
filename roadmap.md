# Roadmap

## Payment & account system repair (approved plan 2026-11-02) — COMPLETE
- [x] Phase 1 DB hardening: billing tables locked (user writes removed), tier INSERT trigger, env-scoped entitlements (`effective_tier`, `subscription_tier_for`, `current_app_env`), curriculum view filter, course tier_required=1 (all three tiers unlock the programme — user confirmed)
- [x] Phase 2 webhook rewrite: event ledger, idempotency, attribution validation, 500-on-error, payment history
- [x] Phase 2 edge functions: customer-portal, manage-subscription (change plan/cancel/resume), reconcile-refunds, hardened get-paddle-price — all deployed
- [x] Phase 2 frontend: verified checkout success page (polls DB, never trusts URL), billing self-service card, account settings with deletion requests
- [x] Phase 3: auth flow fixes (signup confirmation notice, redirect-back after sign-in, recovery-link gating), lesson journey fixes (state reset, cross-module nav, resume position, throttled progress writes), shared catalog config, paid-calls pay-first flow with post-payment scheduling
- [x] Phase 4: Terms / Refund (14-day) / Privacy pages naming Global Executive Marketing Limited, footer legal links + seller disclosure
- [x] Business-rule checks: all 8 catalog prices verified; browser verification of policy pages, course page, footer — no console errors; build OK

## Open (blocked on user)
- [ ] Four Calendly scheduling URLs for paid calls (fallback in place: pay-first, then "we'll email you to schedule")
- [ ] User signs into own preview account for authenticated purchase testing (test card 4242 4242 4242 4242, any future expiry, CVC 123; decline card 4000 0000 0000 0002)
- [ ] Go-live: Paddle identity verification in Payments tab; policy pages should be reviewed against the business before publishing

## Done
- [x] Audit catalog, auth, purchases, account management, entitlements, renewals (docs/payment-flow-audit.md)
- [x] Seller identity confirmed: Global Executive Marketing Limited (on behalf of iRise.academy)
- [x] Payment provider enabled (Paddle) — test + live environments
- [x] Products created: course £149 one-time, 3 subscription tiers, 4 paid-call products
- [x] Business logic confirmed: instant unlock, cancel = access until period end, prorated plan changes, 14-day refund

## Student Onboarding Console (from handoff, Nov 18)
- [x] /onboarding (student) and /admin/onboarding (staff) protected routes, reusing existing sign-in and branding
- [x] Link console from the enrollment journey; irise.academy enrollment routes to /onboarding, console links back to https://irise.academy
- [x] Discount codes, server-side checkout (Paddle sandbox first), separately tracked payment/mailbox/acknowledgment/access states
- [x] Dec 19: sign-up prompt on /onboarding, settings locked to admins, webmail link set, automatic access grant, reserved mailbox names, mailbox creation service (provision-student-mailbox) with student-chosen password and admin Retry provisioning, homepage welcome explainer
- [x] Dec 22 (sandbox/test mode): signed BTO mailbox proxy client (no Mailcow key in project), sandbox test-domain guard, environment-scoped purchase check, server-side email confirmation gate, `?immediate=true` hand-off, 5-step numbered progress list with webhook-only payment polling, Case support tile + `cases_url` setting, transactional email templates & once-per-event triggers, unit tests
- [x] Dec 24 (preview only, not published): documents before payment (checkout refuses until agreements + documents signed; out-of-order payments held for review), course page and preview prompts route to /onboarding, lessons need access Granted, staff scholarship approve/withdraw, same-mode automatic grant, discount uses counted
- [x] Dec 25 (preview only): free lesson page shows laid-out notes instead of an empty video box, Next after the last free lesson leads to enrolment, signed-out Back goes home, lesson lists label un-recorded free lessons Reading, welcome guide no longer says sign in / watch
- [ ] Noticed, not changed (outside the free module): homepage locked-module cards show "0 lessons" to signed-out visitors; homepage "See Pricing" links to /pricing which does not exist; hero "Learn More" button does nothing; lesson media can only be added as a link in Admin (no upload)
- [ ] Free module (Module 0) material: no lesson has a video or document uploaded and notes are outlines only — Patrick is still assembling his videos/written lessons; remind him to add them when Module 0 work resumes. Patrick chose to wait for his own material; keep the current outlines and do not draft replacement lessons.
- [ ] Staff walkthrough of Admin → Onboarding scholarship approve/withdraw (not checked in a browser: no staff test account)
- [ ] Automatic mailbox creation is inert until Patrick adds secrets `BTO_PROV_URL`, `BTO_PROV_HMAC_SECRET`, `MAILBOX_SANDBOX_TEST_DOMAIN`, and `MAILBOX_SANDBOX_ALLOWED_DOMAINS`; untested against the real proxy
- [ ] NDA and student policy approved wording (placeholders block signing and therefore automatic access)
- [ ] Student emails (payment confirmation, mailbox ready, access granted) — Patrick requested a verified Beneficial Title Owner sender. Templates and event triggers exist; blocked on selecting/verifying a sender for this project in email setup. Dec 25 check: beneficialtitleowner.com is not listed as an email domain in the workspace, this project has none selected, and the Beneficiary Mailbox Guide snapshot contains no app-email sender configuration. After domain selection, set up sending, register all three templates, deploy affected functions, and verify without sending real emails unless approved.
- [ ] Signed-in walkthrough of /onboarding and Admin → Onboarding (no test account created on the live backend)
- [x] Versioned NDA/policy acknowledgments, audit log, staff notes, follow-up queue (wording placeholders until pasted)
- [ ] Paid-call booking pages — blocked: four calendar links
