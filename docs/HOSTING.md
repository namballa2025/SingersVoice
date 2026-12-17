# Hosting: www.singersvoice.com on Cloudflare Pages

The app is a static site (HTML, JS, CSS, the model files). It is published to **two hosts on every push to
`main`** by `.github/workflows/deploy-web.yml`:

| Host | Address | Served from | When |
| --- | --- | --- | --- |
| **Cloudflare Pages** | https://www.singersvoice.com (and `<project>.pages.dev`) | `/` | the repo variable `CF_PAGES_PROJECT` is set |
| GitHub Pages | https://namballa2025.github.io/SingersVoice/ | `/SingersVoice/` | until the repo variable `GH_PAGES` is `off` |

**The GitHub page moved with the repo (11 Dec 2026):** while the repo lived in the Enterprise org it was served at
`singersvoice.github.io/SingersVoice/`; since the transfer back to the personal account every deploy goes to
`namballa2025.github.io/SingersVoice/` (the deployment's own URL in Actions → Deploy web). The old address answers
GitHub's "There isn't a GitHub Pages site here" — but a browser that had the app open kept serving it from the
service worker's cache for days, on the build of 10 Dec, with no way for an update to arrive (the owner's recordings
of 15–16 Dec were all made there). Open the new address, sign in again, and install the app again from it.

The `sv-control` service (Cloudflare Worker) and the relay (Fly.io) are unchanged by the move: the service already
answers the site's origins (`www.singersvoice.com`, `singersvoice.com`, the `pages.dev` address, the GitHub page,
localhost — `DEFAULT_ORIGINS` in `services/control/src/app.ts`), and Stripe sends a singer back to whichever of
those the app was opened at (the app says where it lives on each checkout; the service accepts only its own origins).

## Why not stay on github.io

- **GitHub Pages is for non-commercial sites.** Its terms forbid "commercial transactions" and running a SaaS from it.
  The moment plans are sold through Stripe, the site is a commercial service — a complaint or a review can take it down.
- **The repository must be public** for GitHub Pages on a free organization account — and the repo
  `singersvoice/SingersVoice` **is public today: anyone can read every file of the code.** (No secret is in it — the
  secret scan in CI guards that — but the code, the docs and the plans are open to the world.) Private repos get
  Pages only on paid GitHub plans.
- No control over HTTP headers (no security headers, no caching policy), a 1 GB site / 100 GB-a-month soft limit,
  10 builds an hour, and the address `namballa2025.github.io/SingersVoice/` is nobody's brand.
- Cloudflare Pages: free for this size (unlimited requests and bandwidth for a static site, 20,000 files), your own domain
  with its certificate, a global CDN, headers from a `_headers` file (the build writes one), preview deployments,
  the same account as `sv-control` — and the repo can go private.
- Disadvantage of moving: two addresses while the move is on (people with the old link / the old installed app),
  and a few one-time clicks in three places (Cloudflare, Google, GitHub) listed below.

## The move, step by step

Everything is done once. The code is already in the repo — and since 16 Dec the workflow does the Cloudflare side
itself on every push: the Pages project, the deploy, the custom domains `www.singersvoice.com` and `singersvoice.com`
attached to the project, their DNS records written when the domain is on the account and the token may edit DNS,
and the job summary (**Actions → Deploy web → the run → Summary**) listing whatever is still left to do by hand.
No repo variable is needed (`CF_PAGES_PROJECT` only to use another project name; `CF_PAGES=off` to stop it).

### 1. Cloudflare: the token

The deploy uses the same `CLOUDFLARE_API_TOKEN` as `sv-control`, which needs three more permissions.

1. https://dash.cloudflare.com/profile/api-tokens → the token used for SingersVoice → **Edit**
   (or **Create Token → Edit Cloudflare Workers** template and replace the GitHub secret).
2. Permissions — add **Account → Cloudflare Pages → Edit**, **Zone → Zone → Read** and **Zone → DNS → Edit**
   (keep *Workers Scripts → Edit* and the rest); Zone Resources: *All zones* or `singersvoice.com`.
3. **Continue to summary → Save**. If you made a new token: GitHub → repo → **Settings → Secrets and variables →
   Actions → Secrets → `CLOUDFLARE_API_TOKEN` → Update** and paste it. (The token is pasted only there, never in chat.)

### 2. Cloudflare: the domain on the account

`singersvoice.com` has to be on Cloudflare for the records and the certificate to be made for you. If it is not yet:
Cloudflare dashboard → **Add a domain** → `singersvoice.com` → **Free** → Cloudflare shows two nameservers → set them
at the registrar where the domain was bought (replacing the registrar's own; the registrar's help page says where).
Active within minutes to a day; the dashboard says *Active* when it is.

### 3. GitHub: run the deploy

Push anything, or **Actions → Deploy web → Run workflow**. Open the run's **Summary**: it says the `pages.dev`
address, each domain's state (*active* with its https address, or *initializing* while Cloudflare checks the record
and issues the certificate — minutes), and the next thing to do by hand if there is one (the token's permission, the
nameservers, the Google origin). Run it again after each of those. When both domains are *active*,
https://www.singersvoice.com is the app with the padlock, and the GitHub page sends its visitors there.

(Optional: the bare domain to `www` — **Websites → singersvoice.com → Rules → Redirect Rules → Create rule** →
*Redirect from Root to WWW* template, 301. Both serve the app otherwise; the service allows both origins.)

### 4. Google: let the new address sign people in

Google only hands out sign-ins to the addresses it knows.

1. https://console.cloud.google.com → the SingersVoice project → **APIs & Services → Credentials → the
   `SingersVoice Web` OAuth client**.
2. **Authorized JavaScript origins → Add URI**: `https://www.singersvoice.com`; add `https://singersvoice.com` if it
   serves the app too. Keep `https://namballa2025.github.io` while the GitHub page is published. **Save**
   (takes effect within minutes).
3. **Google Auth Platform → Branding** (the consent screen): *Application home page* `https://www.singersvoice.com`,
   *Authorized domains* add `singersvoice.com`; privacy policy `https://www.singersvoice.com/privacy.html`, terms
   `https://www.singersvoice.com/terms.html`.
4. Sign in on https://www.singersvoice.com — your Drive tracks and takes are there (they live in your Drive, not
   on the site).

### 5. Stripe: the return address

The app tells the service where it lives on every checkout, so nothing breaks — but set the default and the
wallet domain:

1. On your PC, in `services/control`: `npx wrangler secret put APP_URL` → `https://www.singersvoice.com`.
2. Stripe dashboard → **Settings → Business → Public details → Website**: `https://www.singersvoice.com`;
   **Settings → Payments → Payment method domains → Add** `www.singersvoice.com` (Apple Pay / Google Pay).

### 6. Send the old address to the new one, then make the repo private

Once sign-in works on the domain (a week or two for people to see the new address is kind):

1. Repo variable `VITE_CANONICAL_ORIGIN` = `https://www.singersvoice.com`. From the next deploy the GitHub page
   sends every visitor to the same page on the domain (`?stay` on the old address keeps you there, for support).
2. Later, when nobody opens the old address any more: repo variable `GH_PAGES` = `off`, and repo → **Settings →
   Pages → Unpublish site**. Remove `https://namballa2025.github.io` from the Google client's origins.
3. Repo → **Settings → General → Danger Zone → Change repository visibility → Private**. Cloudflare Pages
   deploys from the workflow, not from GitHub Pages, so a private repo changes nothing for the site.
   Actions minutes on a private repo: 2,000 a month free for an organization; a deploy takes about 3.

### Checks after the move

- https://www.singersvoice.com/version.json shows `"host": "cloudflare"` and the commit just pushed.
- Sign in, open Tracks (your Drive), start a meet from a phone and join from another device: the service's CORS
  allows the domain (a refused origin shows as a failed `/me` call in the browser's console).
- Pay for a plan in Stripe **test mode**: Checkout comes back to `https://www.singersvoice.com/billing/return`.
- A phone with the **old** installed app: the next open shows "SingersVoice has a new version ready" (the GitHub
  page's build), then — with `VITE_CANONICAL_ORIGIN` set — lands on the domain. The app can be installed again
  from there (the old icon can be removed).

## How a new build reaches an open page (16 Dec)

The page registers its service worker for a PROMPT (`registerType: 'prompt'`, `apps/web/src/main.tsx`,
`lib/update.ts`): a new worker never reloads the page by itself — an auto-updating one would do that in the middle of
a take. Every minute, and whenever the page comes back into view, the worker is asked for an update; a waiting worker
is applied (one reload) the moment the page is not busy — no meet, no take or show page, no save on its way — and
otherwise waits behind a toast ("SingersVoice has a new version ready — Update now"), then applies itself in a quiet moment (nothing touched for a minute; 16 Dec 22:46) once the
page is free. Beside the worker, the page reads `version.json` past every cache (every five minutes, on a return to
view, and on Settings): when the site's build is ahead of the page's and the worker has not come forward within
twenty seconds, the page takes the hard road once per build — every worker unregistered, every cache dropped, the
page fetched afresh with a query no cache has seen. Settings › About says which build THIS PAGE is (`VITE_APP_VERSION`,
the deployed commit) beside the site's, with Update now when they differ. GitHub Pages holds a page at its edge for
up to ten minutes after a deploy; a page that is still behind after the hard road waits that long and tries no more.

The owner's recordings of 16 Dec were made on a build two deployments old — the page had been open for hours, the
worker's update never came, and Settings showed the server's build, not the page's. By hand: a hard reload of the
SingersVoice tab (Ctrl+Shift+R; Cmd+Shift+R on a Mac) fetches the page past the worker and the caches.

## How the build differs per host

`apps/web/scripts/postbuild.mjs`: on GitHub Pages a `404.html` copy of the app (its only way to a single-page app)
and `.nojekyll`; on Cloudflare Pages no `404.html` (Pages serves `index.html` for every route by itself) and a
`_headers` file (`apps/web/scripts/headers.mjs`, the one place): a **Content-Security-Policy** (scripts from the
site, Google's sign-in and Picker and the MediaPipe CDN only; frames from Google only; never framed; docs/SECURITY.md),
`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, a `Permissions-Policy` that keeps the camera,
the microphone and screen capture to the site itself, `Cross-Origin-Opener-Policy`, a year's immutable cache for the
hashed `/assets/*`, a week for the model files, none for the service worker. `vite preview` sends the same headers,
so every browser test runs under the site's policy. `version.json` names the host.
