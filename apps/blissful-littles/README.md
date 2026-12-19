# Blissful Littles

A daycare app for people who don't use apps. One page, big buttons, plain words, and a microphone wherever you'd type.

**Live:** [blissful-littles.netlify.app](https://blissful-littles.netlify.app) · on a phone, open it and tap **Share → Add to Home Screen** (iPhone) or **⋮ → Install app** (Android).

You can also open `index.html` in any browser or put this folder on any static host.

**Redeploy** after changes (from this folder): `npx netlify-cli deploy --prod --dir .`, or connect the repo in Netlify with base directory `apps/blissful-littles`.

## What it does

| For teachers | For each family (own PIN-locked portal) |
| --- | --- |
| **Today**: every child on one screen with one-tap check-in / check-out | Their child's day as a live timeline, plus the past 30 days |
| **Add to day**: Ate, Nap, Potty, Play, Mood, Health, Note, each with quick-tap phrases and **tap-and-talk** dictation | **Tell the teacher something** (a note on the child's day) |
| **Write for everyone here**: one entry logged for every checked-in child | **Schedule a payment**: pick a day and method; it shows up for the teacher and as a reminder |
| **Children**: profile for every child (birthday, allergies, who can pick up, emergency contact, notes) | Payment plan, status and history |
| **Payments**: tuition plan per family (weekly / every 2 weeks / monthly), due and past-due tracking, scheduled payments, mark received, history | **Reminders** meant for everyone or just their family |
| **Reminders**: picture day, closures and more, for everyone or one family, with quick presets | **Notes**: a simple thread with the teacher, by voice or typing |

## Design choices for non-app people

Researched against Brightwheel, Procare and Lillio (formerly HiMama). They all do check-in, daily reports, billing and parent messaging, but they're built for administrators. Blissful Littles keeps the same core and drops the rest:

- **No accounts or passwords.** Tap your name, type a 4-number PIN on a phone-style keypad. The first teacher to open the app sets the teacher PIN.
- **Two taps to log anything.** Pick what happened, tap a phrase, save. Typing is optional.
- **Speech to text everywhere you write.** Logs, child notes, reminders and messages all have a large **Tap and talk** button. It uses Claude dictation when hosted on claude.ai and the browser's built-in speech recognition (Chrome, Edge, Safari) otherwise. If neither is available, it reminds people that the phone keyboard has a microphone key.
- **Plain language.** "Here since 7:52", "Went home 4:10", "Past due since Fri, Dec 12". No jargon, no icons without labels.
- **Accessibility.** 18px body text, buttons at least 44–52px, a bottom tab bar with labels, high contrast in light and dark, and no motion when reduce-motion is on.
- **Bohemian look.** Terracotta, sage, marigold and dusty rose, a rainbow-arch and pampas illustration, and soft Fraunces headings over Nunito.

## Data and storage

- **Standalone** (file or static host): data stays in that browser's `localStorage`. Good for a single front-desk tablet. The empty state offers **Try with sample children** (family PINs 1111 / 2222 / 3333).
- **Hosted on claude.ai**: data syncs live to the artifact's shared database, so the teacher tablet and every parent's phone see the same thing. Daily logs are stored as one document per child per day, so concurrent writes stay small and history stays within limits.

## Honest limits / next steps

1. **PINs are a convenience lock, not security.** For production, move to real per-parent sign-in (e.g. Supabase Auth with magic links or SMS codes) and row-level security, so each family can only read its own child.
2. **Payments are recorded, not charged.** To take cards or ACH, add Stripe Checkout with saved payment methods and webhooks that mark payments received automatically.
3. **Photos** aren't included yet. Add them with object storage (not inside documents).
4. **Push / SMS reminders.** Reminders show in the app today. Text-message delivery (e.g. Twilio) would reach the parents who never open apps at all.
