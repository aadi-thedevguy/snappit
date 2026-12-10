import "server-only";

import nodemailer from "nodemailer";
import { buildCleanupReportHtml } from "./reportHtml";
import type { CleanupDeletedVideo } from "./expiredVideos";

function createGmailTransport() {
  const user = process.env.GMAIL_USER;
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  const refreshToken = process.env.GMAIL_REFRESH_TOKEN;
  if (!user || !clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "Missing Gmail OAuth2 env: GMAIL_USER, GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN",
    );
  }

  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      type: "OAuth2",
      user,
      clientId,
      clientSecret,
      refreshToken,
    },
  });
}

/** Sends the retention cleanup report. Caller must ensure deleted.length > 0. */
export async function sendCleanupReportEmail(deleted: CleanupDeletedVideo[]): Promise<void> {
  const to = process.env.CLEANUP_NOTIFY_EMAIL;
  const from = process.env.GMAIL_USER;
  if (!to) throw new Error("Missing required env: CLEANUP_NOTIFY_EMAIL");
  if (!from) throw new Error("Missing required env: GMAIL_USER");
  if (deleted.length === 0) return;

  const transporter = createGmailTransport();
  await transporter.sendMail({
    from,
    to,
    subject: "Snappit Video Cleanup Cron Ran",
    html: buildCleanupReportHtml(deleted),
  });
}
