# Bloom

Bloom is a family planner that works offline. It brings together reminders, chores, meals, shopping, expenses and journals. Families can share a child’s care log with selected caregivers, including feeding, diaper changes and washroom counts.

## Try it on your device

Use Node.js 22.12 or later.

```sh
cd web
npm ci
npm run dev
```

Vite prints a local link to a sample household. To test offline startup, build and serve the production app with `npm run build` and `npm run preview`, then load it once before going offline.

## Host it for your family

[Set up Supabase and Cloudflare Pages](SETUP.md) for sign-in, invitations and cross-device sync. Google Drive, browser push, scheduled reviews, the Android alarm companion and the isolated password vault each have their own optional setup.

Each caregiver signs in with an invited email. An admin selects caregivers under **Journal → Manage caregivers**. Each device can read synced notes and log new ones while offline after its first sync. Bloom sends those changes when the device reconnects and clears access on its next successful check after a revocation. Existing private journal notes can be copied to the shared log individually.

For local checks, run `npm test` and `npm run build` in `web`. The SQL integration tests in `supabase/tests` use synthetic records and roll back their changes. Use a development database to run them.

Bloom is available under the [MIT License](LICENSE).
