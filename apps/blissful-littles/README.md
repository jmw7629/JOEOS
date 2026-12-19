# Blissful Littles

A daycare app made for Nikki, the one teacher of Blissful Littles, and for the families she cares for. Big buttons, plain words, and a microphone wherever you'd type.

**Live:** [blissful-littles.netlify.app](https://blissful-littles.netlify.app)

## How it works

- **Nikki signs in** with her own password. She's the only account that can see every child, family and payment.
- **Families join by invitation only.** Nikki adds a family, taps **Invite**, and texts or emails them a private link. The link opens a portal showing only their own child(ren). **Make a new link** cancels the old one and signs out anyone using it.
- **Messages reach phones.** Notes, photos, check-ins/outs, health notes and reminders trigger a phone alert (Web Push) for that family; parent notes and scheduled payments buzz Nikki. On iPhone, alerts work once the portal is added to the Home Screen (iOS 16.4+).

## What Nikki can do

| Today | One-tap check-in/out; two-tap logs (Ate, Nap, Potty, Play, Mood, Photo, Health, Note) with quick phrases and **tap-and-talk** dictation; "Write for everyone here" |
| --- | --- |
| Children | Profile per child: birthday, allergies, who can pick up, emergency contact, notes, photos |
| Families | Invitations, tuition plan (weekly / 2 weeks / monthly), due and past due, scheduled payments, mark received, history |
| Reminders | For everyone or one family, with presets; posting one sends a phone alert |
| Notes | A message thread with each family |
| Studio | Her palette (Terracotta, Sage, Marigold, Plum, which families see too), names, password, sign out |

Families see their child's live day and the past 45 days, photos, reminders and tuition. They can schedule a payment, send Nikki notes, and add a note to their child's day.

## First-time setup

1. Open the live link. The first screen says **Hello, Nikki**.
2. Enter the one-time **setup code** (kept in the Netlify environment variable `SETUP_CODE`) and choose a password. After that the setup screen never appears again.

## Own address on noeticbyte.com

Blissful Littles shares the NoeticByte domain as its own branch: **blissful.noeticbyte.com**.
It is a separate business on a separate origin, so it shares no cookies, sign-ins, storage,
code, server or deploys with NoeticByte. Only the domain name is shared.

1. **Netlify** (project `blissful-littles` → Domain management → Add a domain): add
   `blissful.noeticbyte.com`, then set it as the **primary domain**. Netlify then sends the
   old `blissful-littles.netlify.app` address to the new one and issues the HTTPS certificate.
2. **Hostinger** (noeticbyte.com → DNS / Nameservers): add a record
   `CNAME  blissful  →  blissful-littles.netlify.app` (TTL default). Leave every other record alone.

Sign-ins are kept per address, so Nikki signs in once more on the new one. Invitation links
use whatever address the page was opened at, so send them from the new address.

## Architecture

- `public/`: the whole app (`index.html`), service worker (`sw.js`), manifest and icon. No build step.
- `netlify/functions/api.mjs`: one function at `/api/*`. Passwords use scrypt; sessions are HMAC-signed tokens. Each parent token is tied to the family's invitation version, so a new link revokes it. All access checks run on the server: a parent token can only read and write its own family's data and photos.
- Storage: Netlify Blobs (`littles` for data with etag-guarded writes; `littles-photos` for photos, resized to 1600px on the phone before upload).
- Environment variables: `SETUP_CODE`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`.

**Deploy** from this folder: `npx netlify-cli deploy --prod` (functions and dependencies are built by Netlify).

## Limits

- Payments are recorded, not charged. Card or bank payments would need Stripe.
- Alerts go to devices with the portal installed and alerts turned on. Anyone who never installs it won't get alerts; SMS (e.g. Twilio) would cover them.
- Blobs suit one teacher and a few dozen families. Past that, move to a database (Netlify DB / Postgres).
