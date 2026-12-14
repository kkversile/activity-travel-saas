# Voya vendor implementation and freeze checklist

**15 December 2026 · [Reviewed build 0c734c62](https://github.com/kkversile/activity-travel-saas/commit/0c734c62563c4e03de042781a1ce766d2eb3a51c) · Awaiting final sign-off**

Both panels are ready for a final walkthrough on the release build. A demo vendor completed registration through approval. The five-step product editor, Promotions, Reviews, Bookings and Availability are implemented. The recordings show a promotion preview and a product ready to submit. The testers stopped before publishing that offer or submitting that draft.

**Two agreed deferrals** remain for after the freeze.

1. Website and social media posting. [Website](../activity-saas-frontend/src/pages/PartnerGrowthPages.tsx) and [social](../activity-saas-frontend/src/pages/PartnerSocial.tsx) controls exist. End-to-end posting remains outside sign-off.
2. Product cloning. Vendors can copy prices between rate plans within a product. Creating a separate copy of an entire product remains deferred.

## Final checks on the release build

Use test data and record the deployed commit, outlet, result and evidence for each check. These are validation steps within the agreed scope.

- [ ] **Onboarding and bank review.** Request a correction, resubmit, approve and sign in again. Check the KYC documents and signed agreement. Confirm a pending bank account cannot receive payouts. Verify the first eligible account fills an unassigned main outlet and leaves any existing owner assignment intact.
- [ ] **Add Product.** Replace a saved address manually and check that the old map pin clears. Configure two rate plans and multiple visitor categories. Leave one MRP blank, correct it, save, reload and check slots, policies and guest pricing. Submit, verify the admin decision and reconcile [Srini’s feedback](https://docs.google.com/document/d/1DOQtcwFjx3701zRffjr-1HiqFfJ9rS4w/edit) item by item.
- [ ] **Promotions.** Save and reopen a draft. Publish it and compare the checkout price with the preview for eligible and excluded dates. Pause the offer and confirm regular pricing returns.
- [ ] **Availability and bookings.** Change capacity and block a date. Check the guest view after reload. Verify the warning for an existing booking. Confirm a booking, compare the filtered export and queue counts, redeem its voucher once and complete service.
- [ ] **Reviews.** Submit and approve a verified review, post a reply and check the public result. Confirm outlet counts, ratings and reply visibility after reload.
- [ ] **Refunds.** Check the [Phase 15 migration](../activity-saas-backend/prisma/migrations/20261215180000_automatic_policy_refunds/migration.sql) on the target environment. Exercise automatic processing and Finance review with mock captures. Verify the retained vendor amount after a partial refund.

## Vendor onboarding and Agreement

The [eight-step onboarding form](../activity-saas-frontend/src/pages/Onboarding.tsx) covers business profile, contacts and escalation, KYC, licences and insurance, bank and tax, commercial terms, agreement and e-signature, then review and submission.

| Evidence | What was demonstrated |
| --- | --- |
| `Voya-Vendor-Onboarding-Demo.mp4` · 00:00–00:54 | Registration, login with a fresh email OTP, draft saving, business location, non-GST declaration and four synthetic proofs covering PAN, tourism registration, insurance and banking. The initial registration code was unused. |
| Same recording · 00:54–02:03 | Terms, signature, submission, admin review and approved profile. The accompanying QA notes report four verifications, approval email receipt and persistence after sign-in. The profile shows expiry dates, an active outlet and a masked bank account. |
| Malabar Trails and Harbour Trails | Malabar reaches Under review. In `Harbour-Trails-Client-Natural-Walkthrough.mp4`, 01:44–02:48 covers submission through approval. At 03:29 a staff member cannot redeem another outlet’s voucher. Further scenes show access revocation and restoration, readable history for inactive outlets and separate settlement batches with funds held. |
| `Voya Agreement visual sign-off.mp4` and its `- Final` revision | The final [Agreement page](../activity-saas-frontend/src/pages/PartnerAgreement.tsx) comparison shows desktop terms at 1440 × 900 and the corrected 39 px mobile offset at 390 × 844. Users can scroll to Scheduled and Active commission boosts. Example percentages establish layout only. Countersigning and payout calculations still need separate evidence. |

**Bank approval is a separate decision.** The registration demo ran on `aada7ba`, before [PR #256](https://github.com/kkversile/activity-travel-saas/pull/256). A vendor can reach 100% document completion while the payout account is pending. The newer [bank review logic](../activity-saas-backend/src/onboarding/onboarding-bank.ts) queues eligible applications with verified proof. After verification, [outlet assignment](../activity-saas-backend/src/vendor-outlets/vendor-outlets.service.ts) applies only to an active default outlet with no assigned account.

## Vendor platform

### Five-step Add Product / Experience

The [current editor](../activity-saas-frontend/src/components/product-wizard/ExperienceWizardModal.tsx) uses five steps. Earlier Add Product recordings show an older layout.

| Step | Combined implementation evidence |
| --- | --- |
| Basics | Manual and AI-assisted drafts, title, category, venue search and location confirmation. |
| Details & photos | [Generate listing content](../activity-saas-frontend/src/components/product-wizard/ListingAssistant.tsx) in one request, review suggestions and apply selected changes. Individual improvements cover title, summary, description, highlights, inclusions, exclusions and visitor notes. Photo upload, drag-and-drop, cropping, rights confirmation, cover selection and gallery ordering are shown. Munnar and Alleppey drafts were reopened. [AI illustrations](../activity-saas-frontend/src/components/product-wizard/IllustrationPicker.tsx) require accuracy confirmation and supplement a real cover photo. |
| Rate plans & pricing | Compare two plans, set sessions, breaks, capacity, add-ons and manual exceptions. Flag overlapping times. Enter Indian, foreign and SAARC net rates and MRPs, copy prices across plans and reopen a collapsed plan when an MRP is missing or too low. |
| Rates & availability | Selling windows, short dates, blackouts, date and slot overrides, sold-out departures and capacity limits. Guest preview recalculates ticket and extra totals by departure while keeping the supplier net rate private. |
| Policies & submit | Choose which plans receive cancellation, weather and date-change terms. Resolve missing fields and verify accuracy. Phase 5 at 01:44–01:51 shows submission enabled, then deliberately leaves the product in draft. |

### Four areas raised for the freeze

| Area | Recorded evidence and implementation |
| --- | --- |
| [Promotions](../activity-saas-frontend/src/pages/PromotionDialog.tsx) | Early-bird, last-minute and group discounts, product selection, booking and activity windows, weekdays, caps, stacking and 90-day results. At 00:46 in 7A–7C, the ₹841.50 guest price is ₹8.50 below the ₹850 payout. Reducing the discount clears the warning. At 01:00 the tester cancels. [Backend tests](../activity-saas-backend/src/vendor-tools/vendor-tools.service.spec.ts) cover saving and activating drafts. |
| [Reviews](../activity-saas-frontend/src/pages/PartnerReviewsPage.tsx) | Outlet inbox, draft replies, 90-day ratings and recurring topics. Completion unlocks a private review link. The Lagoon recording shows photo submission, moderation, host reply, marketplace display, reporting, hiding and restoration. The later counter check shows 5 → 6 → 5 without refreshing or losing an unsent reply. |
| [Bookings](../activity-saas-frontend/src/pages/Bookings.tsx) | Queue filters, confirmation, rejection with a reason, expiry and badge updates. The agent walkthrough follows a held place through confirmation, PDF voucher, single-use redemption and completion. Weather rescheduling voids the first voucher and issues a replacement at the original price. A follow-up verifies that old notices clear on retry or booking change. |
| [Availability](../activity-saas-frontend/src/pages/Availability.tsx) | Product and option filters, live departures, booked-slot warnings, closure and reopening. At 00:26–00:52 the ₹825 rate and 10-place override survive reload and reopening. The tester restores ₹850 and 12 places, blocks and reopens two days, then edits dates across months. The existing booking stays active. |

### Payments, refunds and operations

- **Payments and settlements.** Phases 11–12 demonstrate simulated capture, failure and retry, vendor confirmation, independent Finance approval, transfer and reconciliation. A ₹1,870 booking produces ₹1,700 payable to the vendor.
- **Refunds.** Phases 13–14 demonstrate configurable rejection and expiry refunds. Where guests can choose a new date or a weather refund, the vendor payout stays on hold pending their choice. Historical demo cases include a ₹467.50 partial refund leaving ₹425 payable to the vendor.
- **Phase 15.** [PR #258](https://github.com/kkversile/activity-travel-saas/pull/258) adds separate switches for full and partial customer cancellation refunds and direct full weather refunds. [Eligibility checks](../activity-saas-backend/src/bookings/policy-refund.ts) require a qualifying agent booking, matching original terms and a captured mock payment. Automated tests cover Finance fallback and proportional settlement recovery. No real money moved.
- **[Reports](../activity-saas-frontend/src/pages/PartnerReportsPage.tsx) and team.** Date and departure filters, Excel/CSV/PDF downloads, history, scheduling, staff invitations, roles, outlet permissions, notification preferences, cutoffs and guest lists. Live scheduled email, SMS and WhatsApp delivery remain unverified.
- **[Help & support](../activity-saas-frontend/src/pages/PartnerVendorScreens.tsx).** Booking-linked requests, status filters, replies, resolution, reopening and saved history. A follow-up shows the assigned supply manager’s contact links and hours on desktop and mobile after reload.

## Verification record

The two original summaries used `30ffd273`. The combined check used `0c734c62`, which also includes [admin coupon evidence links](https://github.com/kkversile/activity-travel-saas/pull/257) and Phase 15. **243 focused tests passed across 21 suites after a frontend rerun.** Earlier counts overlap with these results.

| Checks | Suites | Result |
| --- | ---: | --- |
| Frontend components in jsdom | 10 | 120/121 initially, then 121/121 unchanged. The first run could not find “Use entered address” in the saved-address replacement test. React also emitted test update warnings. |
| Backend Jest tests with mocked dependencies | 11 | 122/122. The onboarding test deliberately simulated an unavailable email provider. |

The comparison used isolated TypeScript transpilation for the backend. It did not run a full type check, deploy changes, apply migrations or repeat the browser journeys. The following commands select the same suites in a configured checkout with dependencies installed.

**From `activity-saas-frontend`**

```sh
npm test -- --maxWorkers=2 --no-cache src/pages/PartnerHubPages.test.tsx src/pages/PartnerReviewsPage.test.tsx src/pages/VendorBookings.test.tsx src/pages/Availability.test.tsx src/pages/PartnerAgreement.test.tsx src/components/ApprovedBusinessProfile.test.tsx src/components/product-wizard/ExperienceWizardModal.test.tsx src/components/product-wizard/VendorDetails.test.tsx src/pages/AgentBookings.test.tsx src/pages/GatewaySettings.test.tsx
```

**From `activity-saas-backend`**

```sh
npm test -- --no-cache --runTestsByPath src/onboarding/onboarding-bank.spec.ts src/onboarding/onboarding.service.spec.ts src/vendor-tools/vendor-tools.service.spec.ts src/vendor-reviews/vendor-reviews.service.spec.ts src/vendor-reviews/guest-reviews.spec.ts src/bookings/automatic-refund.spec.ts src/bookings/booking-expiry.service.spec.ts src/bookings/vendor-booking-queues.spec.ts src/catalogue/vendor-availability.service.spec.ts src/catalogue/activity-prices-availability.spec.ts src/bookings/policy-refund.spec.ts
```

## Evidence sources

This file combines the [onboarding and Agreement handoff](https://github.com/kkversile/activity-travel-saas/blob/e830aec7d5fd390b582db8b107bbe49e34f7d6eb/docs/VOYA-VENDOR-IMPLEMENTATION-2026-12-15.md) and [Partner Hub walkthrough review](https://github.com/kkversile/activity-travel-saas/blob/ec22c5265bf1ee288d94384a7afd2fe6edb38de8/docs/VENDOR_IMPLEMENTATION_SUMMARY_2026-12-15.md). The reviewers sampled frames and used available captions and QA notes. The three onboarding and Agreement files were documented on the other computer. The recordings and local QA logs stay on their source computers.

| Recording group | Playable files | Lookup references |
| --- | ---: | --- |
| Onboarding and Agreement | 3 | Registration demo and both visual comparisons listed above |
| Vendor walkthroughs | 24 | Voya Phases 1–14, Promotions, Reviews, booking and weather follow-ups, Help Support 253 and Supply Manager Verification |
| Chat outputs | 17 | Availability, Reports, Team Settings, web image verification, Munnar, Alleppey and nine AI retry captures |
| Earlier product editor | 8 | `output/video/Voya-Add-Product-*` |
| Malabar Trails | 4 | Two full onboarding exports, progress and one screen capture without further workflow evidence |
| Harbour Trails | 73 | Owner and staff walkthroughs, continuation, corrected screens, client edits, timing check and 60 component clips |

The **129 playable files** include edits and clips of the same journeys. A separate 48-byte `01-vendor-creation.mp4` was unreadable. The completed onboarding recordings cover the application workflow.
