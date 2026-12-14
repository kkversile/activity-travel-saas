# Voya vendor onboarding and Partner Hub implementation summary

**15 December 2026 · Code reviewed at `30ffd273` on `origin/main`**

**Freeze recommendation — run the final checks below before signing off.** The main vendor journeys are implemented. The recordings cover all four areas previously described as in progress, including Promotions, Reviews, Bookings and Availability. They also show two different workflows that are easy to confuse. Vendor onboarding has eight steps. The five-step wizard adds or edits a product.

The agreed deferrals are **website and social media posting** and **product cloning**. Website and social management screens already exist in [PartnerGrowthPages](../activity-saas-frontend/src/pages/PartnerGrowthPages.tsx) and [PartnerSocial](../activity-saas-frontend/src/pages/PartnerSocial.tsx). The reviewed recordings do not establish end-to-end posting. Copying prices between rate plans leaves the product itself unchanged.

## Vendor onboarding

The [onboarding form](../activity-saas-frontend/src/pages/Onboarding.tsx) covers business profile, contacts and escalation, KYC documents, licences and insurance, bank and tax details, commercial terms, agreement and e-signature, then review and submission.

- **Malabar Trails** shows the application reaching Under review. **Harbour Trails** continues through admin review and approval. In `Harbour-Trails-Client-Natural-Walkthrough.mp4`, see 01:44–02:48 for the eight steps and approval, then 03:29 for a staff member being denied access to a different outlet's voucher.
- **Outlet access** covers the owner's consolidated view, staff limited to assigned outlets, revocation and restoration, inactive outlets retaining readable history, and separate booking, report and settlement views. The initial recording ends with approval restrictions. The continuation shows the approved workflow and separate settlement batches with funds held.
- **Newer code needs a fresh check.** The [approved profile](../activity-saas-frontend/src/components/ApprovedBusinessProfile.tsx), document expiry actions and agreement screens changed after the early demos. [PR #256](https://github.com/kkversile/activity-travel-saas/pull/256) queues an eligible approved application with verified bank proof for separate bank review. Once verified, the onboarding account can fill an active default outlet with no bank assigned. An owner's existing assignment must remain intact. See [queue conditions](../activity-saas-backend/src/onboarding/onboarding-bank.ts) and [assignment logic](../activity-saas-backend/src/vendor-outlets/vendor-outlets.service.ts).

## Vendor platform

### Add Product

The current [five-step wizard](../activity-saas-frontend/src/components/product-wizard/ExperienceWizardModal.tsx) supersedes the layout in the older Add Product recordings.

| Step | What the recordings establish |
| --- | --- |
| 1. Basics | Manual and AI-assisted drafts, activity title, category and location. |
| 2. Details & photos | Review and selectively apply AI suggestions. Individual rewrites cover title, summary, full description, highlights, inclusions, exclusions and visitor instructions. Photo search, rights confirmation, crop, cover selection and gallery order are shown. The Munnar and Alleppey rechecks reopen saved drafts. AI illustrations are supplementary and require review. |
| 3. Rate plans & pricing | Compare two plans, configure sessions, breaks, capacity and add-ons, flag overlapping times, set Indian, foreign and SAARC rates and copy prices to another plan. A missing or below-net MRP reopens the affected plan. |
| 4. Rates & availability | Selling dates, blackouts, date and slot overrides, open and sold-out departures. Guest preview recalculates totals by departure, tickets and extras while keeping the supplier net rate private. |
| 5. Policies & submit | Select the plans affected by cancellation, weather and date-change terms. Review readiness, resolve missing fields, preview the guest experience and confirm accuracy. At 01:44–01:51 in Phase 5, submission becomes available and the tester deliberately leaves the listing in draft. |

The phase demonstrations include discarded edits. They establish how the controls and checks behave. They do not close every item in [Srini’s feedback document](https://docs.google.com/document/d/1DOQtcwFjx3701zRffjr-1HiqFfJ9rS4w/edit), which was outside this recording review.

### Four areas raised for the freeze

| Area and code | Evidence and limits |
| --- | --- |
| [Promotions](../activity-saas-frontend/src/pages/PromotionDialog.tsx) | Early-bird, last-minute and group offers, product selection, booking and activity windows, weekdays, limits, stacking and 90-day results. At 00:46 in 7A–7C, the ₹841.50 guest price is ₹8.50 below the ₹850 payout. Reducing the discount clears the warning. At 01:00 the tester cancels. [Backend tests](../activity-saas-backend/src/vendor-tools/vendor-tools.service.spec.ts) cover draft activation. Confirm the published checkout price in the browser. |
| [Reviews](../activity-saas-frontend/src/pages/PartnerReviewsPage.tsx) | Outlet inbox, reply drafts, 90-day ratings and recurring topics. A completed booking unlocks a private review link. The Lagoon demo shows photo submission, moderation, host reply, marketplace display, reporting, hiding and restoration. The follow-up counter recording shows 5 → 6 → 5 without reloading or losing an unsent reply. |
| [Bookings](../activity-saas-frontend/src/pages/Bookings.tsx) | Filter queues, confirm, reject with a reason, expire unanswered requests and refresh badges. The agent-to-completion demo follows a held place through confirmation, PDF voucher, single-use redemption and service completion. Weather rescheduling voids the original voucher and issues a replacement at the original price. The follow-up verifies stale notices clear on retry or booking change. |
| [Availability](../activity-saas-frontend/src/pages/Availability.tsx) | Product and option filters, scheduled departures, capacity and price edits, booked-slot warnings, closures and reopening. At 00:26–00:52 a ₹825 / 10-place override survives reload and reopening. The tester restores ₹850 / 12 places, blocks and reopens two days, then tests bulk changes across months. The existing reservation stays active. |

### Other demonstrated workflows

- **Payments and refunds.** Phases 11–12 show simulated capture, failure and retry, vendor approval, independent finance approval, transfer and reconciliation. The integrated example records ₹1,870 gross and ₹1,700 payable. Phases 13–14 show configurable refunds for rejection and expiry. Where guests have a weather choice, payout stays on hold until rescheduling or a refund decision. Historical demo cases show full reversals and a 50% refund of ₹467.50 leaving ₹425 payable to the vendor. **No real money moved.**
- **[Reports](../activity-saas-frontend/src/pages/PartnerReportsPage.tsx) and team settings.** Date and departure filters, Excel/CSV/PDF exports, history, schedules, staff invitations, roles, outlet access, notification preferences, cutoffs and guest lists. Delivery to real email, SMS or WhatsApp recipients remains unverified.
- **[Help & support](../activity-saas-frontend/src/pages/PartnerVendorScreens.tsx).** Booking-linked requests, status filters, conversation history, replies, resolution and reopening. The later supply manager recording shows contact links and hours persisting after reload on desktop and accessible on mobile.

## Checks before signing off

Use a test vendor and test inventory on the candidate build. Record the build, result and any failed step.

1. **Onboarding** — submit a fresh application, request a correction, resubmit and approve. Verify KYC and the signed agreement after login. Check pending bank restrictions, first verification and protection of an existing payout assignment.
2. **Product** — save and reopen both rate plans, check the guest price and policies, submit through all five steps and confirm the admin review outcome. Reconcile the result with Srini’s checklist.
3. **Promotions** — save a draft, publish it, compare an eligible checkout and an excluded date against the quote, then disable the test offer.
4. **Operations** — confirm a booking, check availability and the booked-slot warning, redeem once, complete service and moderate a review. Confirm badges, reply visibility and outlet boundaries after reload.

**Checks run for this summary.** All 111 tests passed across 10 backend Jest suites at `30ffd273`, using isolated TypeScript transpilation and mocked dependencies. Coverage included onboarding and bank review, vendor tools, guest and vendor reviews, automatic refunds, expiry, booking queues and two availability suites. This review did not rerun browser journeys, apply migrations, type-check the application or validate live providers.

## Recording index

Reviewed sampled frames across **126 playable MP4 files**, cross-checked against available captions, chapter notes, Voya chat results and source. Counts include alternate edits and component clips. The commit contains this summary only. The recordings are local and the filenames below are lookup references for the recording computer.

| Local group | Playable files | Recordings |
| --- | ---: | --- |
| Videos | 24 | `Voya-Phases-1-2-Walkthrough`, Phases 3A–6B, Promotions 7A–7C, Reviews 8A–8C, Verified Reviews 9A–9D, Reviews Lagoon Demo, Review Counters Chrome, Bookings Phase 10, Agent to Completion, Weather Reschedule Refund, Booking Notice Fixes, Phases 11–14 including 14H, 14L and 14P–14U, Vendor Approval Payments, Help Support 253 and Supply Manager Verification |
| Voya chat outputs | 17 | `Availability-Demo`, `Reports-Demo`, `Team-Settings-Demo`, web image verification, two Munnar and two Alleppey recordings, nine AI rewrite and retry captures including the first run |
| `output/video` | 8 | `Voya-Add-Product-*` variants of the earlier editor |
| `outputs/malabar-trails-onboarding` | 4 | Full Onboarding in two resolutions, Onboarding Progress and a screen capture that adds no workflow evidence |
| `outputs/harbour-trails-multi-outlet` | 73 | Owner and staff walkthroughs, onboarding and settlement continuation, corrected screens, client edits, timing check and 60 component clips |

One additional file, `01-vendor-creation.mp4`, was a 48-byte incomplete recording with no playable stream. The completed onboarding videos supplied the evidence above. The review excludes the site's decorative video, uploaded product media and unrelated personal recordings.
