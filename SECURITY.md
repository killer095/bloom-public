# Security policy

## Report a security issue privately

Use [Report a vulnerability](https://github.com/killer095/bloom-public/security/advisories/new) to contact the maintainers through GitHub. Describe the affected version, the feature involved, and the impact. Use fictional profiles and redact account details, credentials, access links and personal data.

## Deploy your own instance

Use your own Supabase, hosting and optional Google Cloud configuration. Keep service keys, OAuth client secrets, signing keys and backup passwords in your own secret manager. The browser needs only the documented public configuration.

Caregiver access is tied to individual sign-ins. Devices keep encrypted copies of synced care notes for offline use. Revoking a caregiver’s access takes effect on an offline device once it reconnects and verifies access. Store password vault backups separately and test recovery before depending on them.

See the [setup guide](SETUP.md) for environment separation and optional integration settings.
