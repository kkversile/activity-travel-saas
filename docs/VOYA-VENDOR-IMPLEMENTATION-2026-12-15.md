# Voya vendor implementation handoff · 15 December 2026

**Freeze recommendation** — One demo vendor completed onboarding. The Agreement page passed the final visual comparison. Promotions, Reviews, Bookings and Availability have working UI logic covered by focused tests. Confirm the live workflows below on the intended release before declaring both panels frozen.

**Agreed deferrals** — Website and social media posting, and product cloning. The checks below are validation work within the current scope.

## What the three recordings establish

Reviewed the three Voya MP4s found locally by sampling frames across each recording. The files are identified by name and timestamp so this handoff works without the original computer. The videos and local QA notes are outside this commit. The repeated activities-hero.mp4 files are landing-page assets.

### Voya-Vendor-Onboarding-Demo.mp4 · 02:03.5

| Time | Observed result |
| --- | --- |
| 00:00–00:19 | New vendor registration followed by email OTP login. The accompanying QA log says the vendor used a fresh login code. The initial registration code was never submitted. |
| 00:19–00:54 | The eight-step application saves a draft, business and contact details, location, non-GST declaration, PAN, tourism registration, insurance and bank proof. The last four are synthetic test documents. |
| 00:54–01:18 | The vendor reviews terms, signs the draft agreement and submits the application for review. |
| 01:18–01:47 | Admin checks the evidence before approval. The QA log records four successful verifications, approval and receipt of the approval email. |
| 01:47–end | The approved profile shows verified documents, expiry dates, an active outlet and a masked bank account. The QA log confirms persistence after sign-in and reload. |

**Bank review is separate.** The profile can show 100% document completion while the payout account remains pending. The run log identifies demo build `aada7ba`. The later [bank review change](../activity-saas-backend/src/onboarding/onboarding-bank.ts) queues the proof for review. Confirm the first verified account is assigned to the intended outlet on the target build. The video ends before that decision.

### Agreement comparison · two 00:45 recordings

| Recording | Evidence |
| --- | --- |
| Voya Agreement visual sign-off.mp4 | At 00:05–00:20 the desktop comparison shows terms, distribution and commission boosts. At 00:25–00:40 the mobile layout stacks and scrolls, with spacing and text differences still visible. |
| Voya Agreement visual sign-off - Final.mp4 | At 00:05–00:20 the desktop summary and terms align at 1440 × 900. At 00:25–00:40 the 39 px mobile offset is fixed at 390 × 844. Horizontal scrolling exposes Scheduled and Active statuses. |

The [Agreement page](../activity-saas-frontend/src/pages/PartnerAgreement.tsx) comparison uses a 10% base commission, a scheduled 15% boost and an active 12% boost. These are example values. Channel eligibility differs by vendor. The comparison verifies presentation only, leaving payout calculations and countersigning unverified.

## Vendor platform at shared revision 30ffd27

The [13 December feedback](https://docs.google.com/document/d/1DOQtcwFjx3701zRffjr-1HiqFfJ9rS4w/edit) discusses product listing, pricing and slots. The [five-step editor](../activity-saas-frontend/src/components/product-wizard/ExperienceWizardModal.tsx) is **Add Product / Experience**. Its steps are Basics, Details & photos, Rate plans & pricing, Rates & availability, and Policies & submit. Vendor onboarding is the separate eight-step application shown above.

The editor supports venue lookup and confirmation, drag-and-drop photos, AI text improvement, short dates on selected fields (DD-MM-YY), Indian / foreign / SAARC net rates and MRPs, and editable slots with breaks and manual exceptions. See [rate plans](../activity-saas-frontend/src/components/product-wizard/VendorRatePlanV2.tsx) and [slot grid](../activity-saas-frontend/src/components/product-wizard/SlotGrid.tsx). AI photo generation, one-click retrieval of every field and acceptance of every feedback item were not established by this review.

| Area | Implementation found in source and component tests | Live check before freeze |
| --- | --- | --- |
| [Promotions](../activity-saas-frontend/src/pages/PromotionDialog.tsx) | Product search, discount and payout preview, draft saving, status and activation controls | Save and reopen a draft, activate it, verify the guest price, then pause and recheck. |
| [Reviews](../activity-saas-frontend/src/pages/PartnerReviewsPage.tsx) | Outlet filters, ratings, replies, drafts and refreshed counts | Reply to a published review, reload and check the reply, rating and outlet counts. |
| [Bookings](../activity-saas-frontend/src/pages/VendorBookings.test.tsx) | Queue filters, confirmation, deadline handling, voucher retry and filtered export | Confirm a test booking, check the action count, open its voucher and compare the export with the filter. |
| [Availability](../activity-saas-frontend/src/pages/Availability.tsx) | Calendar slots, capacity, full / closed / blackout states and read-only mode | Change capacity and add a blackout. Reload and verify the guest booking view reflects both. |

Also submit a product with multiple visitor categories. First omit one required MRP to verify the block, then correct it and check saved slots and policies. For onboarding, exercise rejection, correction and resubmission on the release build.

## Reproduce the focused checks

**91 tests passed in seven frontend suites** on 15 December in a checkout at `30ffd27` with unrelated admin coupon edits. Run from `activity-saas-frontend` with dependencies installed.

```sh
npx vitest run src/pages/PartnerHubPages.test.tsx src/pages/PartnerReviewsPage.test.tsx src/pages/VendorBookings.test.tsx src/pages/Availability.test.tsx src/pages/PartnerAgreement.test.tsx src/components/ApprovedBusinessProfile.test.tsx src/components/product-wizard/ExperienceWizardModal.test.tsx --maxWorkers=2
```

These are component tests using jsdom. No fresh live transactions, backend suite, SMS OTP, or full mobile onboarding run were performed for this handoff. Record the deployed revision and results of the live checks before signing off.
