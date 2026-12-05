# # Smoke Shop storefront

Website and online catalog for # Smoke Shop in North Austin. Products, prices,
stock and photos live in a database and are managed from an Excel spreadsheet
through the admin at `/admin`. The cart works within a visit; checkout is not
built yet.

It runs on Cloudflare Workers: [vinext](https://github.com/cloudflare/vinext)
(Next.js App Router on Vite), a **D1** database for products, an **R2** bucket for
product photos and a rate limiter for admin sign-in.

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
| `app/(shop)/` | Shop pages (home and catalog) and the 21+ gate in `layout.tsx`. |
| `app/(shop)/catalog/` | Storefront catalog: filters, search, stock badges, cart. Categories are defined in `catalog-data.ts`; add one there to make it available in the sheet. |
| `app/admin/` | Admin sign-in and the inventory/photos page. `workbook.ts` reads and writes spreadsheets in the browser. |
| `app/api/admin/` | Admin API: sign-in, sync preview/apply, inventory export, photos. All require a session; writes must come from the site's own pages. |
| `backend/inventory/` | Spreadsheet columns, parsing and validation (`sheet.ts`), photo matching (`images.ts`), the sync planner (`plan.ts`) and database writes (`store.ts`). |
| `backend/db/` | Drizzle schema, D1 access and sample products. Migrations are in `backend/drizzle/`. |
| `backend/media/` | Photo upload, validation and serving from R2 at `/media/…`. |
| `backend/auth/` | Admin password check and signed session cookie. |
| `backend/worker/` | Cloudflare Worker entry point. |
| `tests/` | Node test runner suites; `tests/support/` has the in-memory D1 and R2 used by them. |

Sample product photos and prices in `backend/db/sample-products.json` come from
public listings (source links are in the file). Verify image rights before
using them publicly.
