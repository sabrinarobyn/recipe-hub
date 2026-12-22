# Daily Price Check

Every morning at 04:30 (South Africa) a GitHub Actions job (`.github/workflows/price-check.yml`)
runs `scripts/update-prices.ts`. It:

1. Reads every Product in the live catalogue from Supabase (spreadsheet Products, Products Members
   added, and the catalogue's edits on top).
2. Opens each Product's public Woolworths product page (its **Link**) and, when it has a matched
   Checkers equivalent (match *Same* or *Similar*), the Checkers product page. One page at a time,
   three seconds apart, about 20 minutes for the whole catalogue.
3. Reads the shelf price and, if the item is on promotion, the regular price.
4. Reads the catalogue again and skips products whose listing or pack changed during the check.
   It compares prices against the latest catalogue values. If the catalogue changes again before
   saving, the job stops so an Editor's changes survive. Rerun the job to check against those edits.
   - **Same price**: nothing changes (the **Checked** date stays as it was).
   - **Changed by 30% or less**: saved straight into the catalogue with today's date, so every
     recipe, plan and shopping list updates.
   - **Changed by more than 30%** (shelf or regular price, up or down): not saved. It is held in the
     `price_holds` table and shown at the top of the **Prices** tab to Editors and Admins, who open
     the store link and **Accept** (saves the price) or **Dismiss** (the job won't hold that same
     price again). Big jumps are more often a misread page or a store swapping the product behind a
     link than a real price change.
5. Reports attempted, successful and skipped pages per store on GitHub, alongside updated and
   held prices. Three consecutive store refusals stop that store's checks. The run fails if
   Woolworths reaches that cutoff or fewer than half of its eligible pages can be read.

New Products are not found automatically: add them with **Prices → Add product** (or while writing a
Recipe) and paste the store link. From the next morning the job keeps their price up to date.

## What the prices are

- **Woolworths**: the price in the site's default price zone, as a visitor sees it before choosing a
  store. Woolworths has a few price zones, so your local store may differ slightly.
- **Checkers**: the price for the Checkers Sixty60 store the site picks when no location is set.
  Checkers prices vary by store, so this may not match your shelf.
  **As of 20 Dec 2026 Checkers refuses requests from GitHub's servers (HTTP 403)**, so Checkers
  prices are not updated by the job and stay manual (type them in, or the CSV round trip). After three
  refusals in a row the job stops asking Checkers for that run, and a Checkers refusal doesn't fail
  the run. The job does not try to get around the block.
- Online prices only; in-store specials may differ.

## Stores' rules

Checked on 20 Dec 2026: both stores' `robots.txt` allow general crawlers to read product pages
(Woolworths disallows search, cart and account pages; Checkers disallows login and profile pages).
Woolworths' `llms-full.txt` asks automated tools to use public product pages rather than its internal
APIs, which is what this job does. Neither store offers an official price API. The job does not read
the stores' private APIs, sign in, add to cart, or get around any bot protection. The stores' full
terms of use were not reviewed here; see `docs/research/grocery-price-sources.md`.

## Setting it up

1. Apply `supabase/migrations/20261220150000_price_holds.sql` to the database
   (`npx supabase db push`, see the README). Already applied to the live project on 20 Dec 2026.
2. In GitHub, **Settings → Secrets and variables → Actions**, add:
   - `SUPABASE_URL`: the project URL (the same as Vercel's `VITE_SUPABASE_URL`; the keep-alive
     workflow uses it too).
   - `SUPABASE_SECRET_KEY`: in Supabase, **Project Settings → API Keys → Secret keys** (an
     `sb_secret_…` key; the legacy `service_role` key also works). It can change any data, so keep it
     only in GitHub secrets.
3. **Actions → Daily price check → Run workflow** with *Read pages but save nothing* ticked and a
   limit of 10, to check it can read the stores. Then run it unticked, or wait for the morning.

Run it locally: `SUPABASE_URL=… SUPABASE_SECRET_KEY=… DRY_RUN=1 LIMIT=5 npm run price-check`.
