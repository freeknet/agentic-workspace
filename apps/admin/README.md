# agentic-admin

A Google Workspace-style admin console for [Mail](../mail) and [Drive](../drive), on Cloudflare Workers.

- **Home:** users, storage, today's AI and sending, apps, domains, and anything that needs a look (sending paused, allowance nearly used, unread spam, search index behind).
- **Users:** every mailbox with its use and what's switched on; add a user (within Mail's mailbox rules); per user: who can open the mailbox, mail settings (display name, forwarding, vacation responder, signature, AI drafts), storage and sending, AI use over two weeks, notification devices, and deleting the mailbox (type the address to confirm).
- **Apps:** Mail and Drive status; Drive's trash, full-text search index, and every live share link with a switch to turn it off.
- **Storage:** Drive by file type and each mailbox's database and attachments.
- **AI & sending:** Workers AI Neurons and Resend recipients against their daily limits.
- **Security:** who's signed in, Mail's mailbox rules, the audit log of admin actions, what protects the apps, sign out of every app.

## How it fits together

The console has no data of its own. It calls Mail's `MailAdmin` and Drive's `DriveAdmin` RPC entrypoints over **service bindings**, which never leave Cloudflare and can't be reached from the internet. Those entrypoints are separate from the ones the apps use with each other (Mail only binds Drive's `DriveService`), so Mail can't reach admin actions.

Sign-in is **Cloudflare Access** (its own Access app on its own hostname, such as `admin.example.com`; allow admins only). The Worker also verifies the Access token on every request and fails closed: until `POLICY_AUD` is set it answers nothing. Put `POLICY_AUD`, `TEAM_DOMAIN`, `MAIL_URL`, `DRIVE_URL` and the route in `wrangler.local.jsonc` (copy `wrangler.local.example.jsonc`; it's git-ignored). `ADMIN_EMAILS` (comma-separated Access emails) names the super admins and is required: with it empty, no one gets in, so a person you let into Mail or Drive through a shared Access policy never gets the console. The first one is usually the deployment's owner; super admins create mailboxes for new people and set who can open each.

The shell, theme and service worker come from `packages/shell`, shared with Mail and Drive. The RPC types come from `packages/contracts`; Mail's `MailAdmin` and Drive's `DriveAdmin` implement them, so a change that would break the console fails typecheck.

## Limits for your deployment

The console can only do what Mail's deploy settings allow. Adding users follows Mail's `MAILBOX_CREATION`, `MAX_MAILBOXES`, `RESERVED_ADDRESSES` and `DOMAINS`, which live in Mail's `wrangler.jsonc` (see Mail's README, "Mailboxes and who can open them"). Mail checks them itself, so nothing the console sends can get around them.

- **Who may use the console:** its own Access app. Allow only admins there; anyone it lets in can add, change and delete every mailbox.
- **Who may open each mailbox:** Users → a user → Who can open this mailbox. People also need Mail's Access policy to let them sign in.
- **What happened:** every change made here is recorded with the signed-in admin's email, newest first, under Security → Audit log.

## Develop

```sh
npm ci             # at the repo root; the rest from apps/admin
npm run dev        # with Mail's and Drive's dev servers running, the bindings connect locally
npm run typecheck
npm run lint
npm run deploy     # deploy Mail and Drive first, so their admin entrypoints exist
```
