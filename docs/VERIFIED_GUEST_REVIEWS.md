# Verified guest reviews

Completing a redeemed booking creates one private invitation in the same transaction. A request and one reminder are queued per channel. Each link is valid for 30 days and permits one submission. A holder of the link can submit on behalf of the booking, so send it only to the actual guest. No historical bookings receive automatic requests.

The guest can also open **Review this experience** from a completed website booking's manage page. In **Admin → Guest reviews**, authorised staff can enter the code of a completed, unreviewed booking to retrieve its private QR code. Manual access does not queue a new request or reset the expiry.

## Delivery configuration

Configure the API runtime using the deployment secret manager. Restart the API after changes. The worker checks eligible jobs every minute. Both channels default to off. Review pending jobs before enabling a channel because unexpired requests may be waiting.

| Setting | Purpose |
| --- | --- |
| VOYA_NEW_PUBLIC_URL | Public HTTPS app base including /voya |
| ONBOARDING_ENCRYPTION_KEY | Existing application encryption key. Rotation invalidates outstanding links |
| REVIEW_EMAIL_ENABLED | Set to true to use SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD and SMTP_FROM_EMAIL |
| REVIEW_WHATSAPP_ENABLED | Set to true only after all three templates are approved |
| REVIEW_WHATSAPP_MESSAGES_URL | Versioned HTTPS messages endpoint on graph.facebook.com for your sender phone ID |
| REVIEW_WHATSAPP_TOKEN | Sender access token |
| REVIEW_WHATSAPP_LANGUAGE | Approved template locale, defaults to en |
| REVIEW_WHATSAPP_REQUEST_TEMPLATE | Template name with body parameters for product name and private URL |
| REVIEW_WHATSAPP_REMINDER_TEMPLATE | Template name with the same two parameters |
| REVIEW_WHATSAPP_REPLY_TEMPLATE | Template name with product name and vendor reply excerpt, up to 800 characters |

Use the lead guest's address for agency bookings. Direct bookings can fall back to the booking email. WhatsApp requires explicit lead traveller consent and a number in international format or an Indian ten-digit mobile number. No delivery is attempted for test products. Email requests include a QR code. The reminder needs a successfully sent request and waits at least 72 hours. Submission cancels waiting invitations. The first vendor reply queues a notification.

ReviewDelivery records contain the channel, purpose, attempt count and timestamps. QUEUED jobs are retried up to five provider attempts with backoff. SENT records provider acceptance, SKIPPED covers ineligible recipients, and FAILED indicates retry exhaustion. No delivery receipt tracking is assumed.

## Moderation and display

Admin and super admin users need product editing and booking viewing permissions. Review the text, guest-selected display name and optional photos before approval. Approving, hiding and resolving a vendor report require an audit reason. Reports keep the review visible pending a decision.

Only approved verified guest reviews for completed bookings are shared with the published website and eligible marketplace product view. Each product shows its six latest approved reviews with host replies. Imported and demo reviews remain internal. Hidden reviews disappear when pages reload. Guest photos are re-encoded to WebP with a maximum edge of 640 pixels.
