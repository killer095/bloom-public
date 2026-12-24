# Bloom

Bloom is a self-hosted planner for families that want one place to coordinate daily life. It brings reminders, meals, shopping, spending and care together on phones that may spend part of the day offline.

## Why Bloom exists

Family coordination is easiest when the person doing the work can log it right away and the next person can see what happened. A parent can record a feeding or diaper change on their phone. Another caregiver can see the entry after sync. Each child has a separate caregiver list, so a family can share one child’s care log with the people who need it.

Bloom installs from the browser on Android and iPhone. You can try it on one device, then add sign-in and shared sync when you’re ready. When you host it yourself, you choose the accounts that hold your family’s planner data and files.

## What you can do

| For | Use Bloom to |
| --- | --- |
| Daily routines | Plan reminders, recurring chores and exercise. See the day in a timeline. |
| Meals and shopping | Plan a week of meals, reuse meal plans and keep shared shopping lists. |
| Caregivers | Log feeding, diaper changes, washroom counts and other notes for selected family profiles. Read synced notes and log care offline. |
| Household money | Track income, expenses, subscriptions, loans, repayments and account balances. Review spending by person, account, category or tag. |
| Family files | Connect an optional Google Drive folder for receipts and attachments. Keep private journals and their encrypted backups on your own devices. |

Browser notifications and calendar subscriptions are optional. The Android alarm companion can schedule synced reminders on the phone for offline delivery. The [setup guide](SETUP.md) covers the separate requirements for each option.

## Try it locally

Use Node.js 22.12 or later.

```sh
cd web
npm ci
npm run dev
```

Open the local URL Vite prints to try a sample household. To test offline startup, run `npm run build` and `npm run preview`, open the app once, then disconnect.

## Host it for your family

Follow the [setup guide](SETUP.md) to connect your own Supabase project and deploy to Cloudflare Pages. Start with sign-in and shared sync. Add Google Drive, scheduled reviews, browser push or Android alarms when you need them. Hosting and usage costs depend on the providers and plans you choose.

Invite each caregiver with their own email and choose their access in **Journal → Manage caregivers**. A phone with a synced care log can read and record entries offline. Bloom uploads changes on reconnect and clears a revoked caregiver’s local care log when that phone next verifies access.

## Help improve Bloom

Good areas for contributions include simpler setup, accessibility, Telugu translations, cross-device offline testing, and more flexible meal and care routines. Describe the family workflow in a GitHub issue or pull request and use fictional data in examples. Run `npm test` and `npm run build` from `web` before submitting changes.

Report security issues through the [security policy](SECURITY.md).

## License

Bloom is released under the [MIT License](LICENSE). You can use, modify and redistribute the software by keeping the copyright and license notices.
