import "server-only";

import nodemailer from "nodemailer";
import { buildCleanupReportHtml } from "./reportHtml";
import type { CleanupDeletedVideo } from "./expiredVideos";

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GOOGLE_APP_PASSWORD,
  },
});

/** Sends the retention cleanup report. Caller must ensure deleted.length > 0. */
export async function sendCleanupReportEmail(deleted: CleanupDeletedVideo[]): Promise<void> {
  const to = process.env.CLEANUP_NOTIFY_EMAIL;
  const user = process.env.GMAIL_USER;
  if (!to) throw new Error("Missing required env: CLEANUP_NOTIFY_EMAIL");
  if (!user) throw new Error("Missing required env: GMAIL_USER");
  if (!process.env.GOOGLE_APP_PASSWORD) {
    throw new Error("Missing required env: GOOGLE_APP_PASSWORD");
  }
  if (deleted.length === 0) return;

  await transporter.sendMail({
    from: user,
    to,
    subject: "Snappit Video Cleanup Cron Ran",
    html: buildCleanupReportHtml(deleted),
  });
}
