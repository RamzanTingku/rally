# Setting up Meta: WhatsApp, Facebook and ads (beginner guide)

This guide walks through every Meta account and setting Rally needs, step by step. Meta changes its screens often, so a button may have a slightly different name. Look for the closest match.

**You don't need any of this to write code or run tests.** The test suite uses fakes. You need it to see real WhatsApp messages and Facebook leads in the live demo.

| | |
|---|---|
| Time needed | About 1–2 hours for parts A–F (the demo). Going live (part L) takes days to weeks, because Meta reviews it. |
| Cost | Free to set up. The free WhatsApp test number is enough for the demo. Real ad spend and some WhatsApp template messages cost money later. |
| You'll need | A personal Facebook account, a phone with WhatsApp, an email address, and the Rally API URL (e.g. your Render URL). |

> **Keep tokens and secrets private.** Paste them only into Render's environment settings or a password manager, never into code, chat or screenshots.

---

## What you'll create
```mermaid
flowchart TD
  fb["Your personal<br/>Facebook account"] --> bp["Meta Business portfolio<br/>business.facebook.com"]
  fb --> dev["Meta developer account<br/>developers.facebook.com"]
  bp --> app["Rally developer app"]
  dev --> app
  app --> wa["WhatsApp product<br/>test number, token, webhook"]
  bp --> page["Facebook Page"]
  bp --> ad["Ad account"]
  bp --> ds["Events Manager dataset<br/>(Pixel)"]
  app --> login["Facebook Login for Business<br/>configuration"]
  page --> leads["Lead Ads and Messenger"]
```

---

## Part A: Business portfolio
The business portfolio (formerly "Business Manager") owns the app, WhatsApp account, Page, ad account and Pixel.

1. Make sure your personal Facebook account has **two-factor authentication** on (Facebook → Settings → Accounts Center → Password and security). Meta requires it for business tools.
2. Go to **https://business.facebook.com** and choose **Create an account**.
3. Enter:
   - **Business portfolio name:** `Rally` (or your company name)
   - **Your name** and a **business email** (Meta sends a confirmation to it)
4. Confirm the email.

✅ You now have a business portfolio. Note its **Business ID** (Business settings → Business info).

## Part B: Developer account and app
1. Go to **https://developers.facebook.com** → **Get started**. Verify your phone and email, and accept the developer terms.
2. Open **My Apps → Create app**.
3. **Use case:** choose **Connect with customers through WhatsApp**. (If you're asked for an app type instead, choose **Business**.)
4. **App name:** `Rally`. **App contact email:** your email.
5. **Business portfolio:** choose the one from Part A.
6. Create the app.
7. Open **App settings → Basic** and note the **App ID** and **App secret** (click Show).

| Value | Goes into (Render environment variable) |
|---|---|
| App ID | `META_APP_ID` |
| App secret | `META_APP_SECRET` |

8. On the same page, fill in:
   - **Privacy policy URL:** e.g. `https://<your-portal>/privacy`
   - **Terms of service URL:** e.g. `https://<your-portal>/terms`
   - **User data deletion:** use a "Data deletion instructions URL" pointing to a page that explains how to request deletion

   These are needed later for going live; add them now.

## Part C: WhatsApp test number
1. In the app dashboard, open **WhatsApp → API Setup** (sometimes called "Getting started").
2. Meta shows:
   - a **free test phone number**
   - a **Phone number ID**
   - a **WhatsApp Business Account ID**
   - a **temporary access token** (valid for 24 hours)
3. Under **To**, choose **Manage phone number list** and add **up to 5 recipient numbers**, for example your own WhatsApp number. Each number gets a verification code on WhatsApp; enter it.
4. Press **Send message**. A "Hello World" message should arrive in your WhatsApp from the test number. 🎉

| Value | Goes into |
|---|---|
| Phone number ID | `DEMO_WHATSAPP_PHONE_NUMBER_ID` |
| WhatsApp Business Account ID | `DEMO_WABA_ID` |
| Temporary token | Don't use it in Render; it expires. Use the permanent token from Part D. |

> The test number can message only the (up to 5) numbers you verified. That is fine for a portfolio demo: you show the round trip with your own phone.

## Part D: Permanent token (system user)
The temporary token dies after 24 hours. A **system user** token doesn't expire.

1. Go to **https://business.facebook.com/settings** → **Users → System users** → **Add**.
2. Name `rally-server`, role **Admin**. Create.
3. Select the system user → **Assign assets**:
   - **Apps:** Rally (full control)
   - **WhatsApp accounts:** your WhatsApp Business Account (full control)
4. Click **Generate new token**:
   - App: **Rally**
   - Token expiration: **Never**
   - Permissions: `whatsapp_business_messaging`, `whatsapp_business_management` (add `business_management` too)
5. Copy the token once and store it safely; Meta won't show it again.

| Value | Goes into |
|---|---|
| System user token | `DEMO_WHATSAPP_TOKEN` |

## Part E: Webhook (how messages and form answers reach Rally)
Rally must be deployed first, so Meta can reach it. For local testing, use a tunnel such as `cloudflared tunnel --url http://localhost:4000`.

1. Choose any long random string as the verify token, e.g. from `openssl rand -hex 24`. Put it in Render as `META_WEBHOOK_VERIFY_TOKEN` and deploy.
2. In the app dashboard, open **WhatsApp → Configuration → Webhook → Edit**:
   - **Callback URL:** `https://<your-api>/webhooks/meta`
   - **Verify token:** the same string
3. Click **Verify and save**. Meta calls Rally, which answers the challenge. If it fails, check the Render logs and that the variable is set.
4. Under **Webhook fields**, **Subscribe** to `messages`. (Template status updates use `message_template_status_update`; subscribe to that too.)
5. Test: send "hi" from your phone to the test number. Rally's inbox should show it.

## Part F: WhatsApp Flows (forms inside WhatsApp)
Most Rally forms use **Flows without a data endpoint**: answers come back through the `messages` webhook from Part E. Nothing extra is needed for these.

Only forms that need live data (e.g. remaining ticket stock) use an **endpoint Flow**, which needs an encryption key pair:

1. Generate a key pair on your computer:
   ```bash
   openssl genrsa -des3 -out flows_private.pem 2048
   ```
   ```bash
   openssl rsa -in flows_private.pem -outform PEM -pubout -out flows_public.pem
   ```
   The first command asks for a passphrase; remember it.
2. Upload the **public** key for your phone number, replacing the placeholders and the Graph API version shown in your dashboard:
   ```bash
   curl -X POST "https://graph.facebook.com/<GRAPH_VERSION>/<PHONE_NUMBER_ID>/whatsapp_business_encryption" -H "Authorization: Bearer <SYSTEM_USER_TOKEN>" --data-urlencode "business_public_key@flows_public.pem"
   ```
3. Put the **private** key and passphrase in Render:

| Value | Goes into |
|---|---|
| Contents of `flows_private.pem` | `WHATSAPP_FLOWS_PRIVATE_KEY` |
| Passphrase | `WHATSAPP_FLOWS_KEY_PASSPHRASE` |

Rally creates and publishes the Flows itself from your form builder (through the WhatsApp Business Account), so you don't build them by hand in WhatsApp Manager.

## Part G: Message templates
Messages sent more than 24 hours after a customer's last message must use an **approved template**. Rally submits its templates for you (`quote_ready`, `invoice_due`, `ticket_confirmed`, `shuttle_reminder`, `event_reminder`, `otp_code`). You can watch them in **WhatsApp Manager → Message templates**.

- Approval usually takes minutes, sometimes up to a day.
- Templates are in categories: **Utility** (transactional, e.g. ticket confirmations), **Authentication** (codes) and **Marketing**. Pricing differs by category and country; see Meta's WhatsApp pricing page.
- The test number can use templates too, but only to your verified numbers.

## Part H: Facebook Page and Lead Ads
1. Create a **Facebook Page** for the business (Facebook → Pages → Create), e.g. "Rally Demo Events".
2. In **Business settings → Accounts → Pages**, add the Page to your portfolio.
3. In the app dashboard, add the product **Webhooks** (if it isn't there), choose the object **Page**, and subscribe to:
   - `leadgen` (Lead Ads)
   - `messages` (Messenger), if you'll use Messenger
   using the same callback URL and verify token as Part E.
4. Connect the Page in Rally: **Settings → Integrations → Meta → Connect**. This uses Facebook Login for Business (Part K) and subscribes the Page to the app automatically.
5. **Test without spending money:** open the **Lead Ads Testing Tool** at https://developers.facebook.com/tools/lead-ads-testing, choose your Page and a lead form, and click **Create lead**. It should appear in Rally's inbox within 30 seconds.

   To create a lead form without running ads: Meta Business Suite → **All tools → Instant forms**, or let Rally create one (FR-12.5).

## Part I: Messenger (optional)
After Part H, Messenger messages to your Page reach Rally. Replies follow the same 24-hour rule. Test with your own personal account messaging the Page while the app is in development mode. Anyone with a role on the app can test.

## Part J: Ad account, Pixel and Conversions API
1. **Ad account:** Business settings → **Accounts → Ad accounts → Add → Create a new ad account**. Name it, choose time zone `Asia/Dhaka` and currency (BDT or USD). **You don't need to add a payment method** to test the API: Rally creates campaigns as *paused* and only reads insights.
2. **Dataset (Pixel):** open **Events Manager** (https://business.facebook.com/events_manager) → **Connect data sources → Web** → name it `Rally Demo`. Note the **Pixel / dataset ID**.
3. **Conversions API token:** in Events Manager, select the dataset → **Settings → Conversions API → Generate access token**.
4. **Test events:** Events Manager → your dataset → **Test events**. Copy the **test event code** (e.g. `TEST12345`). Rally's demo sends events with this code, so they appear live in this tab without affecting real ad data.
5. Connect these in Rally through **Settings → Integrations → Meta** (Part K). For the demo agency, the seed script can read them from environment variables:

| Value | Goes into |
|---|---|
| Pixel / dataset ID | `DEMO_META_PIXEL_ID` |
| Conversions API token | `DEMO_META_CAPI_TOKEN` |
| Test event code | `DEMO_META_TEST_EVENT_CODE` |

## Part K: Facebook Login for Business (how agencies connect their accounts)
Each agency connects its **own** Page, ad account and Pixel to Rally. This uses Facebook Login for Business with a saved configuration.

1. App dashboard → **Add product → Facebook Login for Business**.
2. **Settings:**
   - **Valid OAuth redirect URIs:** `https://<your-admin>/integrations/meta/callback`
   - Turn on **Login with the JavaScript SDK**, and add your admin domain under **Allowed domains**
3. **Configurations → Create configuration:**
   - Name `Rally connect`, login variation **General**
   - Access token type: **System-user access token** (long-lived), if offered; otherwise **User access token**
   - Assets: **Pages**, **Ad accounts**, **Pixels / datasets**
   - Permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `leads_retrieval`, `pages_messaging`, `pages_manage_posts`, `ads_read`, `ads_management`, `business_management`
4. Save, and copy the **Configuration ID**.

| Value | Goes into |
|---|---|
| Configuration ID | `META_LOGIN_CONFIG_ID` |
| Graph API version shown in the dashboard (e.g. `v24.0`) | `META_GRAPH_VERSION` |

While the app is in **development mode**, only people with a role on the app (you, plus testers you add under **App roles**) can connect. That is enough for the demo.

## Part L: Going live (real agencies, not needed for the portfolio)
| Step | Where | What Meta checks |
|---|---|---|
| 1. Business verification | Business settings → Security centre | Trade licence or similar document matching the business name and address |
| 2. App review for permissions | App dashboard → App review → Permissions and features | For each permission above: what Rally does with it, plus a short screen recording. Needs the privacy policy and data deletion URLs (Part B). |
| 3. Switch the app to **Live** | App dashboard top bar | Basic settings complete |
| 4. Become a **Tech Provider** | WhatsApp → Tech Provider onboarding | Required to onboard agencies' **own** WhatsApp numbers with **Embedded Signup**. Business verification and app review must be done first. |
| 5. Embedded Signup | WhatsApp → Embedded Signup | Rally shows Meta's signup popup; the agency picks or creates its WhatsApp Business Account and number; Rally stores the returned IDs per agency. |
| 6. A real WhatsApp number (for your own business) | WhatsApp Manager → Phone numbers → Add | The number must not be active on the WhatsApp app (or must be migrated). The **display name** is reviewed. |
| 7. Payment method for WhatsApp | WhatsApp Manager → Payment settings | Needed to send paid template messages. Replies within 24 hours of the customer's message are free. |
| 8. Messaging limits | Automatic | New numbers start with a daily cap on business-started conversations, which rises with good quality and verification. |

## Environment variables summary
| Variable | From part | Required for |
|---|---|---|
| `META_APP_ID`, `META_APP_SECRET` | B | Everything (webhook signatures use the app secret) |
| `META_WEBHOOK_VERIFY_TOKEN` | E | Webhook setup |
| `META_GRAPH_VERSION` | K | All Graph calls |
| `META_LOGIN_CONFIG_ID` | K | Agencies connecting Pages, ad accounts, Pixels |
| `DEMO_WHATSAPP_PHONE_NUMBER_ID`, `DEMO_WABA_ID` | C | Demo agency's WhatsApp |
| `DEMO_WHATSAPP_TOKEN` | D | Demo agency's WhatsApp |
| `WHATSAPP_FLOWS_PRIVATE_KEY`, `WHATSAPP_FLOWS_KEY_PASSPHRASE` | F | Endpoint Flows only |
| `DEMO_META_PIXEL_ID`, `DEMO_META_CAPI_TOKEN`, `DEMO_META_TEST_EVENT_CODE` | J | Demo agency's Pixel and Conversions API |

Per-agency tokens (each agency's own Page, WhatsApp number and Pixel) are **not** environment variables. Rally stores them encrypted in the database when the agency connects.

## Troubleshooting
| Problem | Likely cause and fix |
|---|---|
| "Verify and save" fails | The API isn't deployed yet, the URL is wrong, or `META_WEBHOOK_VERIFY_TOKEN` differs. Check that `GET https://<api>/webhooks/meta?hub.mode=subscribe&hub.verify_token=<token>&hub.challenge=123` returns `123`. |
| Messages sent, but nothing arrives in Rally | `messages` field not subscribed (Part E step 4), or the signature check fails because `META_APP_SECRET` is wrong. Check the Render logs for "invalid signature". |
| Error 131030 "recipient not in allowed list" | With the test number, add the recipient in Part C step 3. |
| Error 131047 "re-engagement message" | More than 24 hours since the customer's last message; use a template. |
| Error 190 "access token expired" | You used the temporary token; switch to the system user token (Part D). |
| Lead Ads test lead never arrives | Page not subscribed to the app (connect it in Rally again), or `leadgen` not subscribed under Webhooks → Page. |
| Test events don't show in Events Manager | Wrong dataset ID, or the test event code isn't set; events can take a minute to appear. |
| Permissions missing when an agency connects | The app is in development mode and that person has no app role, or the permission needs app review (Part L). |
