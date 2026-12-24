# Academy enrolment: read-only QA report (24 Dec) and proposed fixes

Nothing was changed during this check: no code, database rows, secrets, payments, mailboxes, emails, agreements or publishing. All lookups were reads.

## 1. Payment mode

| Where | Mode | Evidence |
|---|---|---|
| Published site (course.irise.academy and the lovable.app address, same build) | Paddle **live** | The served bundle contains a live-prefixed client token and no test one |
| Latest preview | Paddle **sandbox** | Development build config holds a test-prefixed token |

- The published build is the 19 Dec version (published 20 Dec 20:34 UTC). It does not contain the 22 Dec work (no email-confirmation screen, no server checkout gate, no test-domain mailbox form).
- Live checkout is not approved yet. Go-live status: readiness check not started, publish step "action required", verification form "action required", domain review "in review", automated review not started. So "Pay and enroll" on the published site cannot complete a payment today.
- Sandbox price `agnotology_programme_once`: GBP 149.00, one-time (no billing cycle), price active, product active. The live catalogue holds the same price, also active.
- Sandbox payment notifications: the app's destination is active and subscribed to `transaction.completed`. One sandbox `transaction.completed` was processed on 2 Nov; none since.
- Discounts: none in the app's `discount_codes` table and none in Paddle sandbox.

## 2. Mailbox secrets and proxy health

- `BTO_PROV_URL`: not set
- `BTO_PROV_HMAC_SECRET`: not set
- `MAILBOX_SANDBOX_TEST_DOMAIN`: not set
- `MAILBOX_SANDBOX_ALLOWED_DOMAINS`: not set
- Proxy health: could not be checked. With no address or signing secret there is nothing to call. The health check built into `provision-student-mailbox` (`GET ?health=1`) also needs a staff session.
- Effect today: in sandbox the mailbox step refuses with "The test mailbox domain is not set up yet"; nothing is reserved or created.

## 3. Student emails

- No email sending domain is set up for this project (setup not started), so there is no verified sender.
- The sending service the three onboarding emails call (`send-transactional-email`) does not exist in the project. Each email attempt would write "Email not sent: sender not configured" to the audit log. `onboarding_notifications` has 0 rows: no attempt has happened yet.
- Account confirmation emails are separate and go out from the default sender. 4 of 8 accounts are confirmed.

## 4. Tests: real versus simulated

Real (run against the actual system on 22 Dec, by me):
- Signed-out `/onboarding?immediate=true` opens sign-up and keeps the query
- Signed-in `/onboarding` shows the five steps, pre-ticks immediate access, does not save it
- `/onboarding?checkout=return` shows "Confirming your payment…" and does not mark paid
- Case support tile on the dashboard
- Anonymous calls to `provision-student-mailbox`, `onboarding-checkout`, `onboarding-notify` return 401

Simulated only (32 unit tests, pure logic with a fake proxy):
- Signing string and signature, test-domain guard, email/payment gate decisions, idempotent retry, `address_taken`, step list, reserved names, password rules

Never exercised anywhere:
- Sandbox checkout through to the webhook writing `course_purchases` for the course (0 rows)
- Any call to the real proxy; mailbox creation; password set
- Document signing (0 acknowledgments); automatic access grant
- Any of the three emails
- The unconfirmed-email screen in a browser; Admin → Onboarding
- The published site's signed-in flow

## 5. Findings on the rules you asked about

**A. Payment is allowed before documents and agreements.** Confirmed.
- `onboarding-checkout` checks only: signed in, email confirmed, an onboarding record exists. It does not check site agreements or NDA/policy signatures. The Pay button on `/onboarding` is likewise always enabled.
- The displayed order (2 Documents, 3 Payment) is a display order only.
- So today a student can pay £149 while both documents are placeholders, then be stuck: mailbox and automatic access cannot complete.

**B. The checkout gate can be skipped.** `get-paddle-price` hands out the course price without sign-in, and the course page (`CourseDetail` "buy") opens checkout directly. The webhook records a purchase for whichever user id the checkout carried, without checking that email is confirmed. The email gate therefore protects the `/onboarding` button, not the purchase itself.

**C. Lessons do not require completed onboarding.** Confirmed in the live access rule on `lessons`: a lesson is readable when it is free, or the user has a paid `course_purchases` row in the current environment, or their tier is high enough. `onboarding_records.access_status`, document signatures, mailbox state and site agreements are not part of it. Site agreements are enforced only by page redirects in the browser. The "Course & recordings" button on `/onboarding` stays locked, but opening the course page directly works after payment alone. The vault (files.irise.academy) is a separate site; what it checks was not verifiable from here.

**D. Scholarship (100%).** No path exists that grants access while still requiring documents and email:
- A 100% code can be created (1–100 allowed) but needs a matching Paddle discount, and whether Paddle sandbox completes a £0 checkout and sends `transaction.completed` is unverified.
- Staff setting access to "Granted" skips documents and mailbox, and also does not unlock lessons (see C).
- Staff raising a user's tier in Admin → Users unlocks lessons and skips everything.

**E. Smaller defects.**
- Published site and server are out of step: the 19 Dec page calls the mailbox service without the `environment` field the 22 Dec service requires, so mailbox requests from the published site are rejected as invalid.
- `discount_codes.redemptions` is never increased, so a redemption limit never takes effect.
- Automatic grant accepts a paid purchase from any environment (it lists them in the audit note) rather than the current one.
- Any signed-in user can read the NDA/policy documents (reported earlier, left alone).
- One real onboarding record exists (started 23 Dec 23:38, nothing requested, locked).

## 6. Blockers for one synthetic sandbox end-to-end test, in order

1. NDA and Student Policies approved wording, placeholder switched off on both (owner)
2. The four mailbox secrets, with the proxy accepting the test domain (owner)
3. A test student account with a confirmed email in the preview (owner signs up, or I create a temporary one with approval)
4. Decision on step order and lesson gating (findings A–C), otherwise the test passes while proving the wrong rule
5. Optional: email sending domain, only if the three emails must actually arrive; without it the audit note is the expected result

Not blockers: sandbox price, sandbox webhook destination, Paddle live approval.

## 7. Proposed small fixes (for approval; none applied)

1. `onboarding-checkout`: refuse unless site agreements are accepted and every onboarding document is signed at its current version (and none is a placeholder). Disable the Pay button with the reason shown.
2. Webhook: before recording a course purchase, require the user to exist with a confirmed email; otherwise record the payment event as "needs review" for staff instead of granting.
3. Course page buy button: send students to `/onboarding` instead of opening checkout directly.
4. Lessons access rule: for the course-purchase branch, also require `onboarding_records.access_status = 'Granted'`. Tier-based access unchanged. Needs your confirmation, because it changes what payment alone unlocks.
5. Automatic grant: count only a paid purchase in the matching environment.
6. Scholarship: a staff action "Approve scholarship" that records a zero-cost entitlement with an audit entry, so documents, confirmed email and mailbox are still required before access is granted. Needs your confirmation of the rule.
7. Increase `redemptions` when a discounted purchase is confirmed.
8. Tests for each rule above.

Publishing is a separate decision: the published site stays on the 19 Dec version and on live mode until you choose to publish.

## 8. Safe test plan (preview, sandbox only)

1. Preconditions: items 1–3 of section 6 done; confirm preview shows the test-mode banner.
2. Staff: Admin → Onboarding health check shows the proxy reachable and the test domain listed.
3. New student signs up in preview; before confirming, sees only "Confirm your email to continue".
4. Confirm email; accept site agreements; sign both documents.
5. Pay with card 4242 4242 4242 4242; page shows "Confirming your payment…" then Paid. Expect one `course_purchases` row, environment sandbox.
6. Choose a mailbox name and password; expect `name@<test domain>`, status Active, never a beneficialtitleowner address.
7. Expect access "Granted" with an "Access granted automatically" audit entry; lessons open.
8. Expect three email audit entries (sent, or "sender not configured").
9. Negative checks: a second mailbox request does not create a second mailbox; an unsigned student cannot pay (after fix 1); declined card 4000 0000 0000 0002 leaves the record Unpaid.
10. Clean-up: remove only the test student's own rows and the test mailbox.

## Unresolved / not verified

- Proxy health and behaviour (no secrets)
- Whether Paddle completes a 100% discounted checkout
- What files.irise.academy and cases.irise.academy check on their side
- Signed-in behaviour of the published site, Admin → Onboarding
- Whether the main-site handoff passes `?immediate=true` (you reported the handoff itself worked)
