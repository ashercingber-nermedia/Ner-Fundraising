# Ner Media Fundraising

Free, self-serve fundraising sites. Anyone can sign up at `give.nermediagroup.com`, type their organization's name,
and get `their-name.nermediagroup.com` with a "Set up by Ner Media" badge. Raffles (and screens/kiosks) are upgrades
that Ner Media turns on per organization from the owner page at `give.nermediagroup.com/platform`.

One app for many organizations. Each organization has its own branding, campaigns, admins and Stripe account.
Three campaign types: regular, spin raffle, membership.

## Where things live
- **Database + server code**: Supabase project `ner fundraising` (ahtaiifvnplcarbewjve). The schema is in that project's migration history; the server function is `api` (source also in `supabase/functions/api`).
- **Website**: this folder. `npm install`, `npm run build`, publish the `dist` folder (Cloudflare Workers builds work as-is; `wrangler.jsonc` handles page routing).
- `.env` holds only public values (Supabase address + publishable key + the default organization).

## Pages
| Address | What it is |
|---|---|
| `/` and `/c/<campaign>` | Campaign screen (projector / landing page) |
| `/c/<campaign>/donate` | Donate, join, or spin |
| `/kiosk?key=...` | Tablet + card reader screen (link comes from Admin > Settings) |
| `/admin` | Dashboard, donations, campaigns, members, texts, poster, settings |
| `/login` | Admin sign-in by emailed link |

Old Base44 addresses (`/Donate`, `/DonateProspectHeights`, `/SetupRecurring?token=...`) redirect to the new ones.

## Platform settings (Supabase > Edge Functions > Secrets)
| Name | Purpose |
|---|---|
| `STRIPE_PLATFORM_SECRET_KEY`, `STRIPE_PLATFORM_PUBLISHABLE_KEY` | Ner Media's Stripe account with Connect turned on; used to create each customer's Stripe account |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Signing secret of the Connect webhook pointing at `<supabase>/functions/v1/api/stripe-webhook` |
| `RESEND_API_KEY`, `RECEIPT_FROM_EMAIL` | Sends receipts and setup-link emails |
| `PLATFORM_HOSTS` | Comma-separated site hostnames allowed as payment return addresses (e.g. `give.nermediagroup.com`) |

Webhook events needed: `checkout.session.completed`, `payment_intent.succeeded`, `invoice.payment_succeeded`, `customer.subscription.deleted`, `account.updated`.

## Adding a customer
1. Insert a row in `organizations` (slug, name, address, tax ID, domains).
2. Add an `org_invites` row with the customer's email; they sign in at `/login`.
3. They finish Settings (Stripe, logo, colors) and create campaigns.

## Teams and sponsorship levels
- **Teams** (Admin > Teams): each team has a photo, a goal and a "Donate to this team" link; gifts through it are credited to the team.
- **Sponsorship levels** (Admin > Campaigns, regular campaigns): big tiles such as "Parnes Hayom $180 or 12 x $15". Options per level: number of payments, "monthly only", "featured" (top row), and the wording shown on the screen.

## A separate campaign page (same back end)
- Admin > Campaigns > "Hide from the main page": the campaign is reached only by its own link, and its pages don't link to the other campaigns.
- Its own address (optional, set in the database): add the address to `organizations.domains` and `{ "address": "<campaign id>" }` to
  `organizations.campaign_hosts`. That address shows only that campaign, `/c/<campaign>` on the main address goes there, and admin pages stay on the main address.

## Moving a customer in from Base44 (keys never pass through anyone's hands)
1. Create the organization and its campaign (set the campaign's `legacy_names` to the old campaign labels, `''` for unlabeled).
2. Make a one-time token (`secret_import_token` as the owner, or insert its SHA-256 with `create_secret_import`), save it on the Base44 app as the secret `NER_MEDIA_IMPORT_TOKEN`.
3. Add a temporary Base44 function that posts `{ action: "import_base44", token, donations, teams, secrets }` here, run it once, then delete it and the secret.
   This saves the Stripe and Donors Fund keys, creates the Stripe webhook, picks up a card reader, and imports donations and teams (safe to run again with a new token).
4. Run `reconcile_stripe` (owner, or with another one-time token): links old checkouts and subscriptions, records past monthly charges, cancels abandoned checkouts and fixes pledge end dates.

## Subdomains (one-time Cloudflare setup)
- DNS record: type `AAAA`, name `*`, content `100::`, proxied.
- Workers Routes on nermediagroup.com: `*.nermediagroup.com/*` -> worker `ner-fundraising`, and `www.nermediagroup.com/*` -> None (keeps the sales site).
- Supabase Auth > URL Configuration: Site URL `https://give.nermediagroup.com`; Redirect URLs `https://*.nermediagroup.com/**`.

## Optional platform secrets
| Name | Purpose |
|---|---|
| `DONORS_FUND_API_KEY`, `DONORS_FUND_VALIDATION_TOKEN` | One Donors Fund integration key for every organization (they only enter their charity account number) |
| `PLATFORM_DOMAIN` | Defaults to `nermediagroup.com` |

## Texts (group texting through Connext)
Admin > Texts shows every text to and from the organization's Connext number, with a box to text the whole group or one person (words, up to 5 pictures, or both).
- Server: Supabase function `texts` (source in `supabase/functions/texts`, deployed with JWT checks off; it checks admins itself).
- **Start receiving texts** makes a Connext webhook to `<supabase>/functions/v1/texts/connext-webhook?org=<slug>` (signed; secret kept in `org_secrets`).
  Each text from someone in the group goes on to the rest of the group. "called 12", "12 pledged 5000", "12 money in", "I'll collect 12" update the call list; "list" and "mine" text back the list. "add Moshe Katz 732-555-1234" (from anyone in the group, or "Add person" on the page) adds someone right away; the sheet bridge then writes them into the Callers tab.
- The group and the list come from a Google Sheet through a small Apps Script ("sheet bridge") that runs every minute with the sheet key made on the Texts page:
  it pulls `texts_sheet_pending`, writes those updates into the sheet, then posts `texts_sheet_sync` with its Callers tab and list. Changes people make on the sheet go to the group as a "List update" text.

## Matbia and OJC cards
Their own Supabase function, `funds` (source in `supabase/functions/funds`, deployed as one bundled file with JWT checks off), so Stripe and
Donors Fund payments in `api` never depend on it. Database: `20261222_matbia.sql` and `20261222_ojc.sql` (applied together as `matbia_and_ojc_cards`).
- Ner Media's own logins are Supabase secrets: `MATBIA_API_TOKEN`; `OJC_API_USER` and `OJC_API_PASS`.
- Each organization saves its own key in Admin > Settings > Matbia and OJC cards, then ticks the box to offer it.
- OJC: one-time gifts only. Matbia: one-time, monthly or yearly.
- Test mode works for one demo organization only (its slug), never a live customer: `MATBIA_SANDBOX_ORG` + `MATBIA_SANDBOX_TOKEN`;
  `OJC_SANDBOX_ORG` + `OJC_SANDBOX_USER` + `OJC_SANDBOX_PASS`.
- To bundle: `npx esbuild supabase/functions/funds/index.ts --bundle --platform=neutral --format=esm --target=esnext '--external:npm:*' --outfile=funds.js`
