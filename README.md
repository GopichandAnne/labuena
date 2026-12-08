# La Buena Smoke & Vape storefront

Website and online store for La Buena Smoke & Vape in North Austin. Products, prices,
stock and photos live in a database, managed from Excel or automatically from
the POS report, through the admin at `/admin`. Customers order online for pickup
or delivery within 5 miles, and pay in person on the shop's Modisoft terminal.
Deals and promo codes apply at checkout.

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
| Status | | `Active` (default), `Out of stock` (listed with a *Notify me when it's back* button) or `Hidden`. |
| Image | | Photo file names or `https://` links; several separated by `|` (first is the main photo). Blank uses photos named after the SKU: `SKU.webp`, `SKU-2.webp`, `SKU-3.webp`. |
| Description | | One short line. |
| Tags | | Extra search words, separated by commas. |
| Type | | `Vape`, `Tobacco`, `Hemp`, `Kratom` or `None`. Blank uses the category (Vapes and Refills → Vape, Premium cigars → Tobacco, Botanicals → Hemp). |
| FDA authorized | vapes | `Yes` only if this exact product is on FDA's list of authorized e-cigarettes. |
| Made in | vapes | Country of manufacture, from the box. |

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

**Vapes are checked on every import.** A vape is kept off the website (status
*Hidden*, with the reason shown in the preview and the admin) unless *FDA
authorized* is `Yes` and *Made in* is filled in with a country that isn't
China, Hong Kong, Russia, Iran, North Korea, Cuba or Venezuela (Texas SB 2024).
Most disposables sold today (Geek Bar, Lost Mary, Raz, Foger, Off Stamp) fail
both tests: don't list them, and take them off the shelf.

### Photos

In the admin's **Photos** section, drop in any number of JPG, PNG, WebP or GIF
files. They are resized to 1600px in the browser before upload.

- **Easiest:** name each photo after its SKU, like `GB-PULSE-MINT.jpg`; more photos
  of the same product are `GB-PULSE-MINT-2.jpg`, `GB-PULSE-MINT-3.jpg`. It is
  matched to the product immediately, with no need to re-upload the sheet.
- Or type the photo's file name in the Image column. Case, spaces and the
  extension don't matter (`Miami Mint.JPG` matches `miami-mint.webp`).
- Or put an `https://` link in the Image column. Google Drive (shared as
  "anyone with the link") and Dropbox share links are converted to direct
  image links.
- Photos in `public/images/catalog/` that ship with the site can also be used by
  file name.

### Out of stock and back-in-stock alerts

Stock counts are optional. Set a product's Status to `Out of stock` and it stays
listed with a *Notify me when it's back* button; customers leave a phone number
(and agree to one text) or an email. When the product is orderable again (Status
back to `Active`, or stock above 0), the scheduled job sends each of them one
message within 10 minutes. Texts never name the product (carriers filter tobacco
wording); emails do. Code: `backend/stock-alerts/service.ts`.

## Age verification

Every shop page (`app/(shop)/`) sits behind a 21+ gate that asks for a date of
birth (age is worked out in Austin time). Under 21 leads to `/age-restricted`;
an impossible date goes back to the gate. The answer is kept in a cookie for 30
days. The gate is a plain form, so it works without JavaScript. The admin, the
API and the legal pages are not gated. The logic is in `backend/age/gate.ts`.

This gate is self-declared. Every online order, whatever is in it, also needs
a date of birth at checkout showing 21+ (checked on the server and kept on the
order), and a 21+ photo ID check at hand-over, where staff see the date of
birth given online next to the ID check (below).

## Compliance

The rules are in `backend/compliance/rules.ts`; the research behind them is in
the compliance report. Nothing here is legal advice: have an attorney review it.

- **What can be sold online.** Admin → Settings → *Compliance* sets, for each
  product type, whether it is sold online, shown as *In-store only*, or hidden.
  Defaults: vapes in-store only, tobacco sold, hemp hidden, kratom sold. Vapes
  can't be switched to online sale until an age/ID verification service is set
  up and the Texas delivery-seller statement is marked as filed (Texas Health
  & Safety Code §161.452–.456 requires a database age check before an
  e-cigarette delivery order is accepted).
- **Warnings.** Vape and tobacco products (except premium cigars) carry FDA's
  nicotine warning on the catalog and at checkout. Vape orders show the Texas
  e-cigarette notice, also printed on the receipt.
- **Promotions.** Free tobacco or vapes (100%-off "buy X get Y") are never
  applied (FDA free-sample ban), and promo codes don't apply to delivered
  tobacco or vapes (Texas §161.087).
- **Hand-over.** *Hand over…* (pickup) or *Delivered…* (delivery) records the ID
  type, that the photo and age were checked, the name match and the staff
  member. Deliveries and vape orders also need the adult's printed name and a
  signature on screen; the signature is stored and viewable from the order.
  Records are kept, never deleted (PACT Act: 4 years).
- **Delivery label.** Each order has a *Print label* link (4×6) with the
  required PACT Act statement for vape orders.
- **Monthly report.** Orders → *Vape delivery-sales report* downloads a CSV of
  a month's completed online vape sales (one row per product, by city and ZIP),
  for the PACT Act and Texas reports due by the 10th of the next month.
- **Legal pages.** `/terms`, `/privacy` and `/accessibility` are drafts for an
  attorney to review.

## Orders and payments

Customers order online for **pickup** or **local delivery** (see Delivery below).
Staff check photo ID at the counter or at the door.

**All payments go through the shop's Modisoft systems.** Modisoft/Paycue doesn't
offer a gateway or API a custom website can connect to (see
`reports/Modisoft online payments options.md`). So by default customers pay **in
person on the Modisoft terminal**: at pickup, or on delivery (card or cash). The
site never handles card data.

Online card payment stays switched off until Paycue issues gateway credentials
for your Modisoft merchant account:

- If Paycue can add an **Authorize.net** gateway to your merchant account (and
  approves online sales of the products you sell), the site's Authorize.net
  checkout is already built. Set the keys Paycue gives you (below) and "Pay now
  by card" appears at checkout. Money still settles through Modisoft/Paycue.
- Until then, don't connect any other processor.

How ordering works:

- Prices, stock and deals are re-checked on the server when the order is placed.
  Sales tax is added at `SALES_TAX_BPS` (825 = 8.25%) on the discounted subtotal
  plus any delivery fee. Confirm the right rate with your accountant.
- Ordered items are **reserved** right away: the catalog shows stock minus open
  orders, and the database refuses an order that would oversell (two people
  can't both buy the last one).
- The customer gets an order page (`/orders/<private link>`) showing its status,
  plus texts and an email receipt if set up.
- Placing orders is rate-limited per visitor (5 a minute), so nobody can tie up
  stock with fake orders.

**Staff** use **`/admin/orders`**. It refreshes every 30 seconds and shows the
number of new orders in the tab title.

1. *New:* pick the items, then **Mark ready** (pickup) or **Out for delivery**
   (delivery). The customer is told.
2. When handing over, at the counter or at the door, tick that you checked a
   valid photo ID (21+, name matches), collect payment on the Modisoft terminal
   if it isn't paid, and confirm. The items come off stock. Ring the sale up in
   Modisoft as usual so your POS inventory and scan data stay right.
3. **Cancel order** releases the items. A cancelled order that was paid by card
   is flagged *Refund due*; refund it, then click **Mark refunded**.

### Online card payments (only with gateway keys from Modisoft/Paycue)

Ask Paycue whether they can board an Authorize.net gateway on your merchant
account and approve card-not-present sales of your products (the questions are
in the report). If they do, they'll give you an **API Login ID**,
**Transaction Key** and **Signature Key**:

```sh
npx wrangler secret put AUTHNET_API_LOGIN_ID
npx wrangler secret put AUTHNET_TRANSACTION_KEY
npx wrangler secret put AUTHNET_SIGNATURE_KEY
```

Set `"AUTHNET_ENVIRONMENT": "production"` in `wrangler.jsonc` and deploy. In the
gateway's *Account → Webhooks*, add `https://<your-site>/api/payments/authorize-net`
for `net.authorize.payment.authcapture.created`. Payments are re-checked with the
gateway before an order is marked paid. An unpaid card order holds its items for
30 minutes; a job every 10 minutes records late payments and releases expired
holds. You can test with a free Authorize.net sandbox account and card
`4111 1111 1111 1111`, with the keys in `.dev.vars`.

### Paying at pickup or delivery

Admin → Settings → *Paying at pickup or delivery* lists the ways customers can
pay in person: cash, card on the Modisoft terminal, and Zelle, Cash App or
Venmo (each app is offered once the shop's account is filled in). The customer
picks one at checkout; the order, its page, texts and receipts show it, with the
account to pay and the order number to put in the note. At hand-over staff must
tick *Payment received* before confirming; for apps, check the money arrived in
the account, not a screenshot. Code: `backend/payments/in-person.ts`.

## Delivery

Turn delivery on in **`/admin/settings`**. There you set:

- the **radius**: 5 miles by default, as a straight line from 10014 N Lamar Blvd
- the **fee**, an optional **free-delivery threshold**, and a **minimum order**
- **which categories can be delivered**; everything else is pickup only
- an optional **note** shown at checkout (hours, timing)

At checkout the customer picks Pickup or Delivery. The address is looked up with
the US Census Bureau geocoder (free, no key) and must be in Texas and within the
radius; it's checked again on the server when the order is placed. Delivery
orders show the address, distance and a map link on the staff order card. The
customer's order page, texts and email say "Out for delivery" and "Delivered"
instead of the pickup wording.

**Before delivering vapes or tobacco:** vapes, refills, cigars and botanicals
start as pickup only. Delivering vapes, e-liquids or other tobacco to a customer
is a "delivery sale" under the federal **PACT Act**. That means registering with
the ATF and the Texas Comptroller, filing monthly reports, verifying the buyer's
age against a commercial database **before** the sale, and checking ID and
getting an adult (21+) signature at the door. Hemp/THC products have their own
Texas rules. Get your attorney's go-ahead before turning those categories on.
The site's self-declared age gate and ID-at-door checkbox are not database age
verification.

## Promotions

Create deals in **`/admin/promotions`**:

| Kind | Example |
| --- | --- |
| Percent off | 20% off all Geek Bar |
| Dollars off each | $5 off each hookah |
| Sale price | This item for $19.99 |
| Multi-buy | Any 2 disposables for $40 (flavors can be mixed) |
| Buy X, get Y | Buy 2 cigars, get 1 free (or 50% off) |
| Off the whole order | $10 off orders over $50, or 10% off |

Each deal can apply to everything, chosen categories, brands or products. It can
have start and end dates, a minimum order, and an optional **promo code**. Deals
without a code apply automatically. Live deals appear in a "Today's deals" banner
on the catalog, as badges and crossed-out sale prices on products, and under a
**Deals** filter. Code-only deals aren't advertised.

At checkout, each item gets the single best deal (deals don't stack on the same
item), then the best whole-order deal is applied on top. The discount lines show
in the cart, on the order, on the staff card and on the email receipt, and are
stored with the order. Pause, edit or delete deals any time; past orders keep the
discount they got. Check manufacturer program rules and FDA rules (e.g. no free
samples of tobacco products) before running "free" tobacco deals.

## Automatic inventory import

Instead of uploading a spreadsheet by hand, the shop's POS report can update the
site automatically.

1. **Departments.** POS files usually have departments, not the site's six
   categories. The first time a file has an unknown department, the upload
   preview (or the held import) asks you to map it to a category or to
   **Don't list online** (lottery, fuel, beer…). Manage the list in
   `/admin/settings`. Columns like UPC, Description, Dept, Retail Price and QOH
   are recognized; if a file has only "Description", it's used as the product
   name.
2. **By email (recommended).** In Cloudflare, turn on **Email Routing** for your
   domain and route an address such as `inventory@yourshop.com` to this Worker.
   In Modisoft Insights, schedule the item/inventory report (Excel or CSV) to be
   emailed there. In `/admin/settings`, list the sender address. Mail from
   anyone else, or failing DMARC, is refused.
3. **Or by URL** for scripts and automation tools. Set a token with
   `npx wrangler secret put INVENTORY_IMPORT_TOKEN` (24+ random characters), then:

   ```sh
   curl -H "Authorization: Bearer $TOKEN" -F file=@items.xlsx https://<your-site>/api/inventory/import
   ```

Reports are imported as a full product list by default (products missing from
the report are hidden), or as partial updates (set in Settings). Columns the
report doesn't have, like photos and descriptions, are left as they are.
An automatic import is **held for review instead of applied** when the file
isn't recognized, has unmapped departments, has problems on more than 2% of its
rows, or would hide more than the set share of listed products (20% by
default). Held imports show at the top of `/admin/inventory` with **Review**
(same preview as an upload) and **Dismiss**. Every import is logged under
*Recent updates* with where it came from.

## Text messages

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

## Email receipts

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

and set `EMAIL_FROM` (like `La Buena Smoke & Vape <orders@yourshop.com>`), plus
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
# Automatic inventory import URL (optional; see "Automatic inventory import")
npx wrangler secret put INVENTORY_IMPORT_TOKEN
# Order texts (optional; see "Text messages")
npx wrangler secret put TWILIO_ACCOUNT_SID
npx wrangler secret put TWILIO_AUTH_TOKEN
# Email receipts (optional; see "Email receipts")
npx wrangler secret put RESEND_API_KEY
# Online card payments: only with keys from Modisoft/Paycue (see "Online card payments")
npx wrangler secret put AUTHNET_API_LOGIN_ID
npx wrangler secret put AUTHNET_TRANSACTION_KEY
npx wrangler secret put AUTHNET_SIGNATURE_KEY
npm run db:migrate:remote
npm run deploy
```

**Automatic deploys:** with the repository secret `CLOUDFLARE_API_TOKEN` set
(GitHub → Settings → Secrets and variables → Actions), every push to `main` that
passes the tests applies new migrations and deploys (see `.github/workflows/ci.yml`).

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
| `app/admin/` | Admin sign-in and the Orders, Inventory (with photos), Promotions and Settings pages. `workbook.ts` reads and writes spreadsheets in the browser. |
| `app/api/admin/` | Admin API: sign-in, sync preview/apply, inventory export, photos. All require a session; writes must come from the site's own pages. |
| `backend/inventory/` | Spreadsheet columns, parsing and validation (`sheet.ts`), photo matching (`images.ts`), the sync planner (`plan.ts`), database writes (`store.ts`), department mappings, and automatic imports by email or URL (`auto-import.ts`, `inbound.ts`). |
| `backend/db/` | Drizzle schema, D1 access and sample products. Migrations are in `backend/drizzle/`. |
| `backend/media/` | Photo upload, validation and serving from R2 at `/media/…`. |
| `backend/promotions/` | Deal pricing engine (best deal per item, then order-wide), labels, storage and validation. |
| `backend/delivery/` | Address validation, US Census geocoding and the radius check. |
| `backend/settings/` | Shop settings edited in `/admin/settings` (delivery, automatic imports). |
| `backend/orders/` | Cart pricing and tax, customer details, order storage, stock reservation and staff actions. |
| `backend/payments/` | Authorize.net client (hosted payment page, transaction checks, webhook signatures) and the payment service. |
| `backend/notifications/` | Order texts and emails: wording, receipt template, Twilio and Resend clients, sending once, retries. |
| `backend/auth/` | Admin password check and signed session cookie. |
| `backend/worker/` | Cloudflare Worker entry point. |
| `tests/` | Node test runner suites; `tests/support/` has the in-memory D1 and R2 used by them. |

Sample product photos and prices in `backend/db/sample-products.json` come from
public listings (source links are in the file). Verify image rights before
using them publicly.
