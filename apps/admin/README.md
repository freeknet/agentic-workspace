# agentic-admin

A Google Workspace-style admin console for the example.com apps, [agentic-inbox](https://github.com/freeknet/agentic-inbox) (Mail) and [agentic-drive](https://github.com/freeknet/agentic-drive) (Drive), on Cloudflare Workers.

- **Home:** users, storage, today's AI and sending, apps, domains, and anything that needs a look (sending paused, allowance nearly used, unread spam, search index behind).
- **Users:** every mailbox with its use and what's switched on; add a user (from the configured addresses); per user: mail settings (display name, forwarding, vacation responder, signature, AI drafts), storage and sending, AI use over two weeks, notification devices, and deleting the mailbox (type the address to confirm).
- **Apps:** Mail and Drive status; Drive's trash, full-text search index, and every live share link with a switch to turn it off.
- **Storage:** Drive by file type and each mailbox's database and attachments.
- **AI & sending:** Workers AI Neurons and Resend recipients against their daily limits.
- **Security:** who's signed in, what protects the apps, sign out of every app.

## How it fits together

The console has no data of its own. It calls Mail's `MailAdmin` and Drive's `DriveAdmin` RPC entrypoints over **service bindings**, which never leave Cloudflare and can't be reached from the internet. Those entrypoints are separate from the ones the apps use with each other (Mail only binds Drive's `DriveService`), so Mail can't reach admin actions.

Sign-in is **Cloudflare Access** (its own Access app for `admin.example.com`, owner only). The Worker also verifies the Access token on every request and fails closed: until `POLICY_AUD` is set it answers nothing. An optional `ADMIN_EMAILS` secret (comma-separated) narrows it further.

`app/shell/`, `app/theme.ts` and `public/sw.js` are shared with Mail and Drive and kept identical in all three repos.

## Develop

```sh
npm install
npm run dev        # with agentic-inbox and agentic-drive dev servers running, the bindings connect locally
npm run typecheck
npm run lint
npm run deploy     # deploy Mail and Drive first, so their admin entrypoints exist
```
