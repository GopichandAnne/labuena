# # Smoke Shop storefront

Website and online catalog for # Smoke Shop in North Austin. Products, prices,
stock and photos live in a database and are managed from an Excel spreadsheet
through the admin at `/admin`. Customers order online and pick up in
store, paying by card online (Authorize.net) or at pickup.

It runs on Cloudflare Workers: [vinext](https://github.com/cloudflare/vinext)
(Next.js App Router on Vite), a **D1** database for products and orders, an **R2** bucket for
product photos, rate limiters for sign-in and ordering, and a cron trigger for order upkeep.

## Updating inventory (for shop staff)

Sign in at **`/admin`** with the admin password.

1. **Download current inventory (.xlsx).** It has every product with its price,
   stock, status and photo, plus a *Categories* sheet and a *Help* sheet.
2. **Edit it** in Excel or Google Sheets. Change prices and stock, add a row
   for each new product, delete rows for products you no longer sell.
3. **Upload it.** The page lists every change (new, updated, hidden) and every
   problem, with its row number, **before anything is saved**. Click *Apply*.
   A sheet with problems can't be applied, and a sync either saves completely
   or not at all.

| Column | Required | What to enter |
| --- | --- | --- |
| SKU | yes | Your unique product code. Uploading the same SKU again updates that product. |
| Name | yes | Name with flavor or size, as customers should see it. |
| Category | yes | Vapes, Refills, Premium cigars, Glass & hookah, Daily essentials, or Botanicals & edibles (common words like "cigars" or "accessories" also work). |
| Brand | | Used by the Brand filter. |
| Price | | `24.99` or `$24.99`. Blank shows "Call for price". |
| Stock | | Units on hand. `0` shows *Sold out*; 1–5 shows *Only N left*. Blank means stock isn't tracked. |
| Status | | `Active` (default) or `Hidden`. |
| Image | | A photo's file name, or an `https://` link. Blank uses a photo named after the SKU. |
| Description | | One short line. |
| Tags | | Extra search words, separated by commas. |

Column names are matched loosely (`Qty`, `Quantity`, `On hand` all mean
Stock; `Item code` means SKU), so most point-of-sale exports work as they
are. Extra columns are ignored.

- **Full list or partial update.** With *"This file is my complete product
  list"* ticked, listed products missing from the file are hidden and featured
  order follows row order. Untick it to update only the products in the file,
  for example a stock count for one category.
- **Missing columns keep their values.** If the file has no Image column, for
  example, existing photos stay as they are. An empty cell in a column that
  *is* there clears that field.
- **Nothing is deleted.** Removed products are hidden, so they can come back
  and future orders can always refer to them.

### Photos

In the admin's **Photos** section, drop in any number of JPG, PNG, WebP or GIF
files. They are resized to 1600px in the browser before upload.

- **Easiest:** name each photo after its SKU, like `GB-PULSE-MINT.jpg`. It is
  matched to the product immediately, with no need to re-upload the sheet.
- Or type the photo's file name in the Image column. Case, spaces and the
  extension don't matter (`Miami Mint.JPG` matches `miami-mint.webp`).
- Or put an `https://` link in the Image column. Google Drive (shared as
  "anyone with the link") and Dropbox share links are converted to direct
  image links.
- Photos in `public/images/catalog/` that ship with the site can also be used by
  file name.

## Age verification

Every shop page (`app/(shop)/`) sits behind a 21+ gate. Visitors confirm their age
once and the answer is kept in a cookie on that device for 30 days. Answering
"no" leads to `/age-restricted`. The page is still rendered underneath the gate,
so search engines can read it, but it can't be used until the visitor confirms.
The gate is a plain form, so it works without JavaScript. The admin, the API and
the restricted page are not gated. The logic is in `backend/age/gate.ts`.

This gate is self-declared. Real ID checks happen in the shop: staff check photo
ID at pickup. Shipping vapes or tobacco would also need a third-party
age-verification service at checkout and an adult signature on delivery
(PACT Act).

## Orders and payments

Customers order online and **pick up in store**; staff check photo ID at
pickup. Checkout (`/checkout`) offers:

- **Pay now by card** through Authorize.net's hosted payment page. Card details
  are typed on Authorize.net's page and never touch this site. Available once
  the Authorize.net keys are set (below).
- **Pay at pickup** (cash or card in the shop). Turn it off with
  `PAY_AT_PICKUP: "false"` in `wrangler.jsonc`.

How it works:

- Prices and stock are re-checked on the server when the order is placed. Sales
  tax is added at `SALES_TAX_BPS` (825 = 8.25%); confirm the right rate with your
  accountant.
- Ordered items are **reserved** right away: the catalog shows stock minus open
  orders, and the database refuses an order that would oversell (two people
  can't both buy the last one).
- An unpaid card order holds its items for 30 minutes, then is released
  automatically. A scheduled job runs every 10 minutes to record payments and
  release holds.
- The customer gets an order page (`/orders/<private link>`) showing its status.
  Bookmarking it is how they check on their order.
- Placing orders is rate-limited per visitor (5 a minute), so nobody can tie up
  stock with fake orders.

**Staff** use **`/admin/orders`**. It refreshes every 30 seconds and shows the
number of new orders in the tab title.

1. *New:* pick the items, then **Mark ready**. The customer's page updates.
2. *Ready for pickup:* when the customer arrives, **Hand over…**, tick that you
   checked a valid photo ID (21+, name matches), collect payment if it's
   pay-at-pickup, and **Confirm pickup**. The items come off stock.
3. **Cancel order** releases the items. A cancelled order that was paid by card
   is flagged *Refund due*. Refund it in the Authorize.net dashboard, then
   click **Mark refunded**.

### Setting up Authorize.net

Stripe and most mainstream processors don't allow vape or tobacco sales, so card
payments go through Authorize.net. You'll need a **high-risk merchant account**
from a provider that accepts vape and tobacco merchants and connects to the
Authorize.net gateway.

1. **Test in the sandbox first.** Create a free sandbox account at
   developer.authorize.net. In it, go to *Account → Settings → API Credentials &
   Keys* to get the **API Login ID**, a **Transaction Key** and a **Signature
   Key**. Put them in `.dev.vars` and restart `npm run dev`. Checkout now offers
   card payment. Use test card `4111 1111 1111 1111` with any future expiry
   date and any CVV.
2. **Go live.** With your production Authorize.net account's keys:

   ```sh
   npx wrangler secret put AUTHNET_API_LOGIN_ID
   npx wrangler secret put AUTHNET_TRANSACTION_KEY
   npx wrangler secret put AUTHNET_SIGNATURE_KEY
   ```

   Set `"AUTHNET_ENVIRONMENT": "production"` in `wrangler.jsonc`, then
   `npm run db:migrate:remote` and `npm run deploy`.
3. **Webhook (recommended).** In Authorize.net, go to *Account → Webhooks* and
   add `https://<your-site>/api/payments/authorize-net` for the event
   `net.authorize.payment.authcapture.created`. Payments are then recorded
   within seconds. Without it they're still recorded, when the customer returns
   from the payment page or by the 10-minute job. Every notification's
   signature is checked, and the transaction is re-read from the API before an
   order is marked paid.

### Text messages

Customers can tick **"Text me about this order"** at checkout. It starts
unticked: carriers require customers to opt in themselves. Those who do get a
text when:

- the order is received (for card orders, once payment is confirmed)
- it's ready for pickup (with the amount to pay, if paying at pickup)
- the shop cancels it, if they were told about the order in the first place

Texts are order updates only and **never name products**, because carriers
filter tobacco and vape content in SMS. Each kind is sent at most once per
order. Failed texts are retried by the 10-minute job for up to a day, and a
texting problem never blocks an order. Staff see each text's status on the
order card. Customers who reply STOP are opted out by Twilio automatically.

To turn texts on:

1. **Create a Twilio account** and buy a phone number (or use a toll-free
   number).
2. **Register for business texting.** US carriers block unregistered business
   texts. For a local number, register your Brand and a Campaign under
   *Messaging → Regulatory Compliance → A2P 10DLC* (choose the "Customer care"
   or "Account notification" use case). For a toll-free number, complete *Toll-Free
   Verification*. Approval can take days to a few weeks. Describe the opt-in as
   "unticked checkbox at online checkout" and use the message examples above.
3. **Add the keys:**

   ```sh
   npx wrangler secret put TWILIO_ACCOUNT_SID
   npx wrangler secret put TWILIO_AUTH_TOKEN
   ```

   In `wrangler.jsonc`, set `TWILIO_MESSAGING_SERVICE_SID` (the Messaging
   Service your registration created, `MG…`) or `TWILIO_FROM` (the number, like
   `+15125550000`), and set `SITE_URL` to the site's address so texts link to
   the order. Then `npm run db:migrate:remote` and `npm run deploy`.

### Email receipts

Customers who enter an email at checkout get:

- **a receipt or confirmation** when the order is placed: itemized with tax and
  total, marked "Paid by card" with the transaction number or "Pay at pickup",
  with the pickup address, the photo ID reminder and a link to the order page;
- **a cancellation notice** if the shop cancels, saying a card payment will be
  refunded.

There's no "ready" email; that's what the text is for. Emails use the same
send-once, retry and status display as texts (*Messages* on each order card in
`/admin/orders`). Receipts are transactional, so giving an email is all the
consent they need.

To turn them on, create a [Resend](https://resend.com) account and verify the
shop's domain (add the DNS records it shows). Before you rely on it, check that
your email provider's acceptable-use policy allows a tobacco and vape retailer
to send order receipts. Then:

```sh
npx wrangler secret put RESEND_API_KEY
```

and set `EMAIL_FROM` (like `# Smoke Shop <orders@yourshop.com>`), plus
optionally `EMAIL_REPLY_TO` and `SITE_URL`, in `wrangler.jsonc`. Run
`npm run db:migrate:remote` and `npm run deploy`. If Authorize.net is also set to
email its own receipts, customers who pay by card get both; you can turn
Authorize.net's off under *Account → Settings → Email Receipts*.

## Run locally

Use Node.js 22.13 or later. Check out the project in a folder without `#` in its
path; vinext can misread it when loading its config.

```sh
npm ci
cp .dev.vars.example .dev.vars   # sets the local admin password
npm run db:migrate               # creates the tables in the local database
npm run db:seed                  # optional: loads 46 sample products
npm run dev
```

Open `http://localhost:3000/catalog`, and `http://localhost:3000/admin` with the
password from `.dev.vars`. The local D1 database and R2 bucket are simulated
under `.wrangler/state/`; delete that folder to start over.

| Command | What it does |
| --- | --- |
| `npm test` | Builds the Worker, then runs unit tests and server-rendering tests against in-memory D1 and R2. |
| `npm run typecheck` / `npm run lint` | TypeScript and ESLint. CI runs these and the tests on every push. |
| `npm run db:generate` | Creates a migration after you change `backend/db/schema.ts`. Then run `npm run db:migrate`. |
| `npm run cf-typegen` | Regenerates `worker-configuration.d.ts` after changing bindings in `wrangler.jsonc`. |

## Deploy to Cloudflare

One-time setup, from this folder:

```sh
npx wrangler login
npx wrangler d1 create labuena          # copy the printed database_id into wrangler.jsonc
npx wrangler r2 bucket create labuena-media
npx wrangler secret put ADMIN_PASSWORD  # at least 12 characters
# Order texts (optional; see "Text messages")
npx wrangler secret put TWILIO_ACCOUNT_SID
npx wrangler secret put TWILIO_AUTH_TOKEN
# Email receipts (optional; see "Email receipts")
npx wrangler secret put RESEND_API_KEY
# Card payments (optional; see "Setting up Authorize.net")
npx wrangler secret put AUTHNET_API_LOGIN_ID
npx wrangler secret put AUTHNET_TRANSACTION_KEY
npx wrangler secret put AUTHNET_SIGNATURE_KEY
npm run db:migrate:remote
npm run deploy
```

After that, `npm run deploy` publishes changes, and `npm run db:migrate:remote`
applies any new migrations before a deploy that needs them. Then upload your
inventory at `https://<your-worker>/admin`.

The Workers Paid plan ($5/month) is recommended. The Free plan allows 10 ms of
CPU time per request, and applying a sheet with thousands of rows will likely
need more. Spreadsheets are read in the browser to keep server work small.

## Project layout

| Path | What's there |
| --- | --- |
| `app/(shop)/` | Shop pages (home, catalog, checkout, order status) and the 21+ gate in `layout.tsx`. |
| `app/(shop)/catalog/` | Storefront catalog: filters, search, stock badges, cart. Categories are defined in `catalog-data.ts`; add one there to make it available in the sheet. |
| `app/admin/` | Admin sign-in, the orders page and the inventory/photos page. `workbook.ts` reads and writes spreadsheets in the browser. |
| `app/api/admin/` | Admin API: sign-in, sync preview/apply, inventory export, photos. All require a session; writes must come from the site's own pages. |
| `backend/inventory/` | Spreadsheet columns, parsing and validation (`sheet.ts`), photo matching (`images.ts`), the sync planner (`plan.ts`) and database writes (`store.ts`). |
| `backend/db/` | Drizzle schema, D1 access and sample products. Migrations are in `backend/drizzle/`. |
| `backend/media/` | Photo upload, validation and serving from R2 at `/media/…`. |
| `backend/orders/` | Cart pricing and tax, customer details, order storage, stock reservation and staff actions. |
| `backend/payments/` | Authorize.net client (hosted payment page, transaction checks, webhook signatures) and the payment service. |
| `backend/notifications/` | Order texts and emails: wording, receipt template, Twilio and Resend clients, sending once, retries. |
| `backend/auth/` | Admin password check and signed session cookie. |
| `backend/worker/` | Cloudflare Worker entry point. |
| `tests/` | Node test runner suites; `tests/support/` has the in-memory D1 and R2 used by them. |

Sample product photos and prices in `backend/db/sample-products.json` come from
public listings (source links are in the file). Verify image rights before
using them publicly.
