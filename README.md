# 🎥 Snappit

<img style="margin-inline: auto;" src="apps/web/public/assets/images/thumbnail.png" alt="thumbnail image" width="100%" height="100%" />

Snappit is a powerful, full-stack screen recording and video hosting platform. It features a modern Next.js web application and a companion Chrome Extension (Manifest V3) that allows users to record their screen, tab, or window seamlessly from anywhere on the web.

Recorded videos are safely buffered using IndexedDB and ArrayBuffers to handle massive files without memory crashes, and are effortlessly synced to the web app for uploading, playback, and sharing.

---

## ✨ Features

### Web Application

- **Screen Recording:** Native screen, window, and tab capturing using the `MediaDevices` API, with an optional circular webcam face bubble (Loom-style) composited in the browser on `/record`.
- **Face + screen:** Toggle camera on/off before recording and pick a corner (top/bottom × left/right); one WebM upload — no separate face track.
- **Custom Video Player:** A bespoke native HTML5 video player featuring custom controls, picture-in-picture, playback speed, skip forward/backward, and keyboard shortcuts.
- **Secure Authentication:** Seamless Google OAuth login powered by Better Auth.
- **Robust Upload Pipeline:** Large file handling with drag-and-drop support, automatic thumbnail generation, and metadata extraction.
- **Modern UI:** Beautiful, responsive, and accessible interface built with Tailwind CSS, Radix UI (Shadcn), and Lucide icons.

### Chrome Extension

- **Record Anywhere:** Initiate screen recordings from any browser tab without keeping the Snappit web app open.
- **Manifest V3 Architecture:** Utilizes Offscreen Documents to securely record media in the background.
- **Cross-Origin Syncing:** Securely transfers massive video blobs from the extension's isolated environment directly into the web app's IndexedDB via Content Scripts.
- **Authentication Aware:** Reads HTTP-only session cookies to ensure only authenticated users can initiate recordings.

---

## 🛠️ Tech Stack

**Frontend (Web):**

- Next.js (App Router)
- React
- Tailwind CSS
- Shadcn UI
- React Hook Form + Zod

**Backend & Data:**

- Drizzle ORM
- PostgreSQL
- Better Auth
- AWS S3 and CloudFront

**Extension:**

- Chrome Extension API (Manifest V3)
- Background Service Workers & Offscreen Documents
- Chrome Messaging & Content Scripts

---

## Monorepo and video processing

The Next.js app sends events from Vercel. It does not run Inngest Connect. The video worker runs as a long-lived Docker container on the VPS and establishes the outbound Inngest Connect connection.

The web app lives in `apps/web`, the worker in `apps/video-worker`, and shared database, event, validation and storage code in `packages`. The Chrome extension remains in `extension`.

## 🚀 Getting Started

### Prerequisites

- **Node.js** (v22.4 or higher), **pnpm 10.28.0**
- **PostgreSQL** database (local or hosted, e.g., Supabase/Neon)

### 1. Fork and Clone the Repository

```bash
git clone https://github.com/aadi-thedevguy/snappit.git
cd snappit
```

### 2. Install Dependencies

```bash
corepack enable
pnpm install --frozen-lockfile
```

### 3. Environment Variables

Copy `apps/web/.env.example` to `apps/web/.env` and fill in the placeholders (never commit real secrets).

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_BASE_URL` | Public app URL (local: `http://localhost:3000`) |
| `DATABASE_URL` | PostgreSQL connection string |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth for Better Auth sign-in |
| `S3_BUCKET_NAME` / `AWS_REGION` / `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Video object storage |
| `S3_ENDPOINT` | Optional custom S3 endpoint |
| `CLOUDFRONT_KEY_PAIR_ID` / `CLOUDFRONT_PRIVATE_KEY` | Signed playback URLs |
| `ARCJET_API_KEY` | Bot / rate-limit protection (required in production for cleanup and other protected routes) |
| `CLEANUP_CRON_SECRET` | Bearer token for the retention cleanup API |
| `CLEANUP_NOTIFY_EMAIL` | Inbox that receives cleanup reports |
| `GMAIL_USER` | Gmail address used as SMTP user / From |
| `GOOGLE_APP_PASSWORD` | Google account app password for nodemailer |

_Follow these docs for AWS CloudFront and S3 setup:_
[https://github.com/aws-samples/amazon-cloudfront-signed-urls-using-lambda-secretsmanager/tree/main/1-Create_S3_Bucket](https://github.com/aws-samples/amazon-cloudfront-signed-urls-using-lambda-secretsmanager/tree/main/1-Create_S3_Bucket)

_(Note: Ensure your Google OAuth credentials have `http://localhost:3000/api/auth/callback/google` added to the Authorized redirect URIs)._

### 4. Setup the Database

For a disposable local database, push the current schema:

```bash
pnpm db:push
```

For shared or production databases, use generated migrations instead:

```bash
# create SQL from schema changes; review the generated file
pnpm db:generate

# apply pending SQL migrations once
pnpm db:migrate
```

The repository's `drizzle.config.ts` loads `apps/web/.env`, so `DATABASE_URL` must point to the intended database before running these commands. Review generated SQL before applying it, especially changes involving existing production columns or data.

### 5. Run the Web Application

```bash
pnpm dev:web
```

The app should now be running on http://localhost:3000.

---

## Video retention cleanup

Snappit retains recordings for **30 days** (see the terms page). A scheduled job deletes expired rows from `snappit_videos` and their S3 objects:

- `{userId}/videos/raw/{videoId}.webm`
- `{userId}/videos/processed/{videoId}.mp4`
- `{userId}/thumbnails/{videoId}.jpg`

The app owns deletes, storage cleanup, and email. Schedule the HTTP call with your favourite cron provider — for example [Vercel Cron](https://vercel.com/docs/cron-jobs), `node-cron`, system cron on Linux, or an AI agent scheduler such as Codex or Grokbot. An hourly cadence works well; leftover rows from the per-run budget are picked up on the next tick.

### Endpoint

`POST /api/internal/cleanup`

- **Auth:** `Authorization: Bearer <CLEANUP_CRON_SECRET>`
- **Rate limit:** Arcjet shield + sliding window of **5 requests / minute** (applied before Bearer auth). Needs `ARCJET_API_KEY` in the web app env — same key as other protected routes.
- **Live run:** deletes eligible videos (created more than 30 days ago), then emails `CLEANUP_NOTIFY_EMAIL` when at least one row was deleted
- **Dry run:** `POST /api/internal/cleanup?dryRun=1` (or JSON body `{ "dryRun": true }`) — lists candidates only; no S3/DB deletes and no email

### Safety invariant (S3 then DB)

1. Delete all three S3 keys for a video before deleting its database row.
2. Only delete the DB row when every S3 delete succeeds (`DeleteObject` is idempotent for missing keys).
3. If S3 fails, keep the DB row so the next scheduled run retries.
4. If S3 succeeded and the DB delete fails, the next run finds the row again; S3 deletes become no-ops and the DB delete is retried — no permanent orphan.

Each invocation aims to finish within about **5 seconds**, processing a limited batch and leaving leftovers for the next schedule tick.

### Scheduling the endpoint

Point any scheduler at your deployed app:

```bash
curl -X POST "https://<your-app>/api/internal/cleanup" \
  -H "Authorization: Bearer $CLEANUP_CRON_SECRET"
```

Examples of triggers that work the same way:

- **Vercel Cron** — call the path on a cron expression (still send the Bearer header; use a route that can read `CLEANUP_CRON_SECRET`)
- **node-cron** — schedule the `curl`/`fetch` POST from a long-running Node process
- **Linux system cron** — e.g. `0 * * * * curl -X POST … -H "Authorization: Bearer …"`
- **AI agent schedulers** — Codex, Grokbot, or similar tools that can fire an authenticated HTTP request on a timer

### Local smoke test

```bash
# Unauthorized
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/internal/cleanup

# Dry run (requires CLEANUP_CRON_SECRET in apps/web/.env)
curl -s -X POST "http://localhost:3000/api/internal/cleanup?dryRun=1" \
  -H "Authorization: Bearer $CLEANUP_CRON_SECRET"
```

Gmail reports use nodemailer with an [app password](https://support.google.com/accounts/answer/185833): set `GMAIL_USER` (SMTP From), `GOOGLE_APP_PASSWORD`, and `CLEANUP_NOTIFY_EMAIL` (To). Generate a strong Bearer secret with:

```bash
openssl rand -hex 32
```

Put that value in the app as `CLEANUP_CRON_SECRET` and use the same token in your cron provider’s Authorization header.

---

## 🧩 Chrome Extension Setup (Local Development)

The extension records **screen + optional face** the same way as the web `/record` flow: a circular webcam bubble is composited in-browser into a single WebM. Choose face on/off and bubble corner in the toolbar popup before you start. While recording, a **Loom-style circular face preview** is injected on top of ordinary web pages (extension-origin iframe, same corner on every tab). Stop from the toolbar popup when you reopen it; no extra browser window is opened.

To test the Chrome Extension locally and sync it with your local Next.js environment:

1. Open your Chromium browser and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (toggle in the top right corner).
3. Click **Load unpacked** in the top left corner.
4. Select the `extension/` folder located inside the `snappit` repository.
5. Open the `extension/background.js` and `extension/popup.js` files and ensure `APP_URL` is set to `http://localhost:3000` (comment out the production URL during local development).
6. Click the extension's **Reload** icon on the `chrome://extensions/` page to apply changes.

---

## 🤝 Contributing

Contributions are highly welcome! If you'd like to improve Snappit:

1. Fork the project.
2. Create your feature branch (`git checkout -b feature/AmazingFeature`).
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`).
4. Push to the branch (`git push origin feature/AmazingFeature`).
5. Open a Pull Request.

---

## 📝 License

Distributed under the MIT License. See `LICENSE` for more information.

## Notes

- **Retention cleanup** is implemented in-app at `POST /api/internal/cleanup`; schedule it with any cron provider as documented above. The repo does not ship a built-in schedule for retention.
- **Abandoned uploads** (`processing_status = uploading` older than 24 hours) are still cleaned opportunistically when a user starts a new upload; that path is separate from the 30-day retention job.
