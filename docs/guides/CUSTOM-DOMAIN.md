---
type: guide
status: current
summary: "Put the staging deployment on app.marsafreight.com: why Cloud Run in me-central1 cannot map a domain, the Cloudflare Worker used until traffic grows, the Google load balancer to move to later, and the app settings that change."
known-issues:
  - "Written 1 Dec 2026. The app answers on app.marsafreight.com through the Worker (deploy/cloudflare-worker.js); redirects and the sign-in cookie were not checked in detail."
  - "The landing page is deployed at its workers.dev address. Whether marsafreight.com and www are attached as custom domains, and the www redirect rule, are not recorded here yet: confirm and update the Landing page section."
  - "TRUST_PROXY=3 behind the Worker or the load balancer is a reasoned hop count, not yet measured. Sign in from two networks and read the session's ip."
  - "The Worker's ORIGIN is the web service's run.app address. If the web service is deleted and recreated, update it."
aliases: ["Custom domain", "marsafreight.com setup"]
tags: [marsa/ops, marsa/deployment]
---
# Custom domain: app.marsafreight.com

Part of [[docs/DEPLOYMENT]]. The domain `marsafreight.com` was bought at Namecheap. Subdomains cost nothing; each is a DNS record.

## Layout

| Address | Goes to | Set up in |
|---|---|---|
| `marsafreight.com`, `www` | Landing page (not built yet; any static host) | Cloudflare DNS |
| `app.marsafreight.com` | The MARSA web app on Cloud Run | Cloudflare Worker now; Google load balancer later |
| MX and SPF records | Namecheap email forwarding (keep them) | Cloudflare DNS |

The API is not exposed on the domain. The web app reaches it through its own `/api/proxy` route, so one hostname is enough, and the session cookie stays on `app.marsafreight.com`.

## Why not Cloud Run domain mapping

Cloud Run domain mappings work in ten regions: asia-east1, asia-northeast1, asia-southeast1, europe-north1, europe-west1, europe-west4, us-central1, us-east1, us-east4, us-west1. Neither me-central1 (Doha) nor me-central2 (Dammam) is one of them, and Google marks the feature Preview and "not recommended for production" (checked on 1 Dec 2026 at https://docs.cloud.google.com/run/docs/mapping-custom-domains). `gcloud beta run domain-mappings create` also stops at "domain not verified" before it says anything about the region, so the docs page is the evidence, not that command.

The options in me-central1 are:

| Option | Cost | Use when |
|---|---|---|
| Cloudflare (free plan) with a Worker | Free (Worker free tier: 100,000 requests a day) | Staging and early users |
| Global external Application Load Balancer with a serverless NEG and a Google-managed certificate | About $18 a month plus traffic | Real traffic |

Cloudflare does not show visitors a human check by default. That appears only if Under Attack Mode, a challenge rule or bot protection is switched on, or if Cloudflare judges a visitor suspicious.

## Setup with Cloudflare

1. Cloudflare: **Add a domain** `marsafreight.com`, Free plan. Keep the imported records (the placeholder A and `www` CNAME, five MX and the SPF TXT for email forwarding).
2. Namecheap: **Domain tab, Nameservers, Custom DNS**, paste the two Cloudflare nameservers (`angelina.ns.cloudflare.com` and `rob.ns.cloudflare.com` for this account). All DNS records now live in Cloudflare, not in Namecheap's Advanced DNS. Check with `dig +short NS marsafreight.com`. Cloudflare marks the zone Active within about two hours.
3. Cloudflare DNS: add an `A` record, name `app`, value `192.0.2.1` (a dummy), **Proxied** on. The Worker answers; the address is never used.
4. Cloudflare Workers: create `marsa-app` from `deploy/cloudflare-worker.js`, then add the route `app.marsafreight.com/*` on the zone.
5. Redeploy the services so the app knows its address (below).

The Worker forwards each request to the web service's run.app address, sets `x-forwarded-host` and `x-forwarded-proto`, passes the visitor's real address in `x-forwarded-for` (from `cf-connecting-ip`), and rewrites redirect `Location` headers back to the public host.

## App settings that change

`PUBLIC_BASE_URL` must be the https address users open: it feeds `WEB_ORIGIN`, the trusted origins, links in emails and the WhatsApp link. `TRUST_PROXY` is the number of proxy hops in front of the API (see [[docs/reference/ENVIRONMENT]]); it is 2 on plain Cloud Run, and one more hop is expected with the Worker or the load balancer.

```bash
export PUBLIC_BASE_URL=https://app.marsafreight.com TRUST_PROXY=3
for k in api worker web; do
  deploy/gen-service-yaml.sh $k marsa-dev-515123 652202572409 me-central1 \
    | gcloud run services replace - --region me-central1 --project marsa-dev-515123
done
```

Everyone has to sign in again afterwards, because cookies belong to a hostname. The Microsoft (Entra) redirect address and the email sender domain for Phase 5 should use this domain.

## Checks

- `https://app.marsafreight.com/` loads the web app and sign-in works.
- A redirect (for example opening a page while signed out) stays on `app.marsafreight.com`.
- Sign in from two networks: the session rows show two different `ip` values, not Cloudflare's. If both show the same address, change `TRUST_PROXY`.

## Landing page (marsafreight.com and www)

- **Code:** a separate private GitHub repo, `marsa-landing` (local copy `~/work/marsa-landing`): plain HTML and CSS in `public/`, English only, no cookies or trackers, `_headers` for security headers, a draft `privacy.html`. Kept out of this repo so the product code, tenant-security code and deploy files are not shared with whoever edits the site, and Cloudflare reads only the site.
- **Hosting:** Cloudflare, from Git. The setup screen offered the Workers flow (deploy command `npx wrangler deploy`, no build command, static files from `public`). The first deploy is at `https://marsa-landing.marsalogisticsqa.workers.dev`. Nothing is stored in Cloudflare; the repo is the source.
- **Updating the site:** edit, check locally (`python3 -m http.server 8080 --directory public`), commit and push to `main`. Cloudflare redeploys by itself (see Deployments in the project for status and rollback). Only `main` goes live. A manual rebuild is needed only after changing a Cloudflare setting.
- **Attaching the domain:** delete the two placeholder records first (A `marsafreight.com` to 192.64.119.213 and CNAME `www` to `parkingpage.namecheap.com`), then project **Settings, Domains & Routes, Add, Custom domain** for `marsafreight.com` and `www.marsafreight.com` (Custom domain, not Route). Keep the MX and SPF records and the `app` record. Optionally add a redirect rule from `www` to the bare domain, then switch off the workers.dev address.
- **Before it is announced:** the contact address on the page is a personal Gmail (move to a `marsafreight.com` forwarding address); the copy mentions document cross-checking and customs profiles, but staging runs the Sales module only and the Qatar, UAE and Saudi customs values are marked "not confirmed" ([[docs/guides/customs-countries]]), so check each claim against what a new user can do; the privacy page is a draft for review.

## Moving to the load balancer later

1. Create a global static IP, a serverless NEG for `marsa-web`, a backend service, a URL map, a managed certificate for `app.marsafreight.com`, an HTTPS proxy and a forwarding rule on port 443, plus an HTTP to HTTPS redirect on port 80.
2. In Cloudflare DNS, point `app` at the new IP and set it to **DNS only** (grey cloud), then delete the Worker.
3. Keep `PUBLIC_BASE_URL`. Re-measure `TRUST_PROXY` as above.
4. Optionally restrict the web service to the load balancer: `gcloud run services update marsa-web --ingress=internal-and-cloud-load-balancing`. Leave the API's ingress alone, because the web service calls it over its public address.
