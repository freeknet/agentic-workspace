# Agentic Drive

A single-owner file drive on Cloudflare's free tiers, made to sit next to
[Mail](../mail). Files live in R2, folders and share links
in a Durable Object's SQLite database, and the whole app is behind Cloudflare
Access. The inbox talks to it over a Worker service binding, so it can save
attachments to Drive and send big files as links.

## Features

- A Material Design 3 interface (MUI v9) modelled on Google Drive: My Drive,
  Recent, Starred and Trash; list and grid views with image thumbnails;
  sortable columns; a details panel; light, dark or system theme; works on
  phones (drawer and New button).
- **Right-click menus** on files, folders and selections (Preview, Download,
  Rename, Copy link, Share, Move, Star, File information, Move to trash), on
  trashed items (Restore, Delete forever) and on empty space (New folder, File
  upload).
- **Multi-select** with click, Ctrl/Cmd-click and Shift-click, with a selection
  bar; **drag items onto a folder or a breadcrumb** to move them; Undo in the
  snackbar for moves, stars and trashing.
- **Keyboard:** Delete (trash), F2 (rename), Enter (open), Ctrl+A, Esc,
  Alt+C (new folder), Alt+U (upload), arrows in the preview.
- Folders, upload (button or drag and drop anywhere), download, rename, move.
- Files up to 5 GB: the browser uploads 50 MiB parts through an R2 multipart
  upload, so no request comes near the 100 MB request cap. Progress, cancel,
  and retry per part.
- Preview for images, video, audio, PDF and text, with Range requests so video
  seeks and big PDFs open fast.
- Share links: `https://<host>/s/<token>`, with an expiry (7 days to 1 year,
  or never), a download counter, and a revoke button. Anyone with the link can
  download; everything else needs the owner's Access login.
- Search by name, trash with restore (deleted for good after 30 days), and a
  storage meter against R2's 10 GB free allocation.
- Dark mode; works on phones.

## Free-tier limits

| Thing | Limit | Where it comes from |
|---|---|---|
| Storage | 10 GB-month free | R2 |
| Downloads | Free (no egress fees); 10 M reads/month | R2 |
| One file | 5 GB (set in `shared/limits.ts`) | This app |
| One request | 100 MB, so uploads go in 50 MiB parts | Zone plan |
| Worker CPU | 10 ms/request; bytes are streamed, never buffered | Workers Free |

## How the inbox uses it

`workers/service.ts` exports `DriveService`, a `WorkerEntrypoint`. The inbox
binds it in its `wrangler.jsonc`:

```jsonc
"services": [{ "binding": "DRIVE", "service": "agentic-drive", "entrypoint": "DriveService" }]
```

Methods: `info`, `list`, `search`, `getItem`, `saveFile` (a stream into a
folder path such as `["From email"]`), `beginUpload` / `uploadPart` /
`completeUpload` / `abortUpload`, and `createShareLink`. Each takes the
signed-in person's Access email as its first argument (`owner`) and scopes to
that person's files, so Mail can't act for one user while reading another's.
Service bindings stay inside Cloudflare and can't be called from the internet.

## Setup

1. `npm ci` at the repo root, then run the rest from `apps/drive`
2. Create the bucket: `npx wrangler r2 bucket create agentic-drive`
3. Zero Trust → Access → Applications:
   - a self-hosted app for `drive.<your domain>` with an allow policy for your
     email; put its **Application Audience (AUD) tag** in `POLICY_AUD` in
     `wrangler.local.jsonc` (copy `wrangler.local.example.jsonc`; it's git-ignored). Keep it a separate app from the inbox's: Access's team
     session already means one sign-in covers both, and a shared app would make
     every Mail login hop through the Drive hostname too;
   - a second self-hosted app for `drive.<your domain>/s` with a **Bypass**
     policy for Everyone, so share links open without a login.
4. Set `PUBLIC_URL`, `MAIL_URL`, `ADMIN_URL` and the `routes` pattern in `wrangler.local.jsonc` to your hosts.
5. `npm run deploy`

## Development

```bash
npm run dev        # Access is skipped in dev
npm test           # Workers runtime tests (vitest + @cloudflare/vitest-plugin)
npm run typecheck
```

> **Upgrading an existing (single-user) drive to per-user files:** set
> `DRIVE_PRIMARY_OWNER` to your Access email before deploying. Files created
> before this change have no owner recorded; the first start after the var is
> set claims them for that email so they stay visible. Leave it empty on a
> fresh deployment.

## Security notes

- Every request except `/s/*` needs a valid Access JWT for a person (service
  tokens are refused).
- Each person's files are private to them: every item is tagged with its
  owner's Access email, and every browse, search, edit, trash, copy and share
  action is scoped to the signed-in owner. `DRIVE_USERS` only decides who may
  open Drive at all. Share links (`/s/<token>`) stay public — the token is the
  credential — and the admin console is the only reader that spans owners.
- Files are served with `X-Content-Type-Options: nosniff` and a sandbox CSP, and
  HTML, SVG, XML and JavaScript are always downloads, so an uploaded file can't
  run script on the Drive origin.
- Share tokens are 24 random bytes. Share pages send `noindex` and
  `no-referrer`. Trashing a file turns its links off at once.
