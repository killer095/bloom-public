# Host your own Bloom

## 1. Create a Supabase project

Use a fresh project for each environment. Install the [Supabase CLI](https://supabase.com/docs/reference/cli/introduction), sign in with `supabase login` and run these commands from the repository root.

```sh
supabase link --project-ref YOUR_PROJECT_REF
supabase db push --remote
```

In Supabase Auth, set **Site URL** to your Bloom origin. Add the exact preview URL to the preview project if you run a preview. Keep email confirmation enabled and use the invite flow for family members. Create and confirm the first owner under **Authentication → Users**. Then run the onboarding SQL with your own values through a trusted `psql` connection to the linked database.

```sh
psql -v owner_email=owner@example.com -v "family_name=My family" -f supabase/setup/first-family.sql
```

Use the connection details from **Connect** in Supabase. Enter the database password at the prompt or via your local credential manager. The script creates a family for that confirmed owner and can be run again safely.

## 2. Deploy the web app

Import your fork into [Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/build-configuration/). Set the root to `web`, the build command to `npm run build`, the output folder to `dist` and the Node version to 22. Set these variables for each environment, using that environment’s Supabase project.

| Environment variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key, or the legacy anon key |
| `SUPABASE_URL` | Same project URL, for the calendar and Android feed functions |
| `SUPABASE_PUBLISHABLE_KEY` | Same publishable key, for the feed functions |

Deploy, sign in as the owner, then add profiles and invite family members from **Family settings → People and invitations**. Use the HTTPS site once on each phone before testing offline mode. Install the planner from the browser’s Home Screen menu.

## 3. Connect Google Drive if you want attachments

Create a Google Cloud project and enable Drive API. Create a **Web application** OAuth client in Google Auth Platform, set its authorized JavaScript origin to your exact Bloom origin and grant access to the intended Google account in the consent screen. Use a separate client or project for a preview deployment. Bloom uses Google’s [OAuth popup code flow](https://developers.google.com/identity/oauth2/web/guides/use-code-model) and the [`drive.file` scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

1. Set `VITE_GOOGLE_DRIVE_CLIENT_ID` in Cloudflare Pages to the OAuth client ID and redeploy.
2. Add the following values in [Supabase Edge Function Secrets](https://supabase.com/docs/guides/functions/secrets) for the same environment. Generate the token key with `openssl rand -base64 32` and save it separately in a password manager.

   | Edge Function variable | Value |
   | --- | --- |
   | `BLOOM_DRIVE_ORIGIN` | Your exact HTTPS Bloom origin, without a trailing slash |
   | `BLOOM_DRIVE_CLIENT_ID` | The same web OAuth client ID |
   | `BLOOM_DRIVE_CLIENT_SECRET` | The OAuth client secret |
   | `BLOOM_DRIVE_TOKEN_KEY` | A base64-encoded 32-byte encryption key for refresh tokens |

3. Run `supabase functions deploy bloom-family-drive --use-api`. The function verifies Supabase sessions and checks each requested operation against the household’s access. Keep the client secret and token encryption key in Edge Function Secrets.
4. As a family admin, open **Family settings → Google Drive**, connect the chosen Google account and upload a sample receipt. Open it from a second invited device to verify family access. Bloom creates its own folder for each household and writes only to its linked folder and app-managed subfolders. Keep the Drive folder private.

## Optional integrations

**Scheduled reviews.** Enable `pg_cron` and execute [review-jobs.sql](supabase/setup/review-jobs.sql). Review jobs write summaries inside your own database.

**Browser push.** Generate a VAPID keypair with `npx web-push generate-vapid-keys` and a separate dispatch secret with `openssl rand -hex 32`. Set `BLOOM_PUSH_PUBLIC_KEY`, `BLOOM_PUSH_PRIVATE_KEY`, `BLOOM_PUSH_SUBJECT` (a valid `mailto:` or HTTPS URI) and `BLOOM_PUSH_SCHEDULER_KEY` in your Edge Function Secrets. Deploy with `supabase functions deploy bloom-scheduled-push --use-api`. In Supabase Vault, store the VAPID public key as `bloom-push-public-key`, the scheduled-push function URL as `bloom-push-url` and the same dispatch secret as `bloom-push-dispatch-key`. Enable `pg_cron` and `pg_net`, then run [push-jobs.sql](supabase/setup/push-jobs.sql).

**Android offline alarms.** Follow the [companion build and pairing guide](alarm-companion/README.md). A signed APK is built separately for each authorized Bloom hostname.

**Password vault.** Publish `web/vault` as a separate static HTTPS site with its existing `_headers` file. Set `VITE_BLOOM_SITE_ORIGIN` and `VITE_BLOOM_VAULT_URL` on the planner and rebuild. Back up the encrypted vault file separately and verify that you can restore it before relying on it.

## Config and data

Keep DB passwords, signing keys, private API keys and refresh-token encryption keys in a secret manager or password manager. Bloom includes only the documented Supabase URL, publishable key, Google OAuth client ID and vault URL in the browser bundle. Use your own provider accounts and keep production and preview data in separate Supabase projects. Use fictional profiles and notes for tests. Hosting and API quotas depend on your own provider plans.
