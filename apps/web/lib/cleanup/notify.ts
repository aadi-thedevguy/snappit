import "server-only";

import nodemailer from "nodemailer";
import { buildCleanupReportHtml } from "./reportHtml";
import type { CleanupDeletedVideo } from "./expiredVideos";

/** Sends the retention cleanup report. Caller must ensure deleted.length > 0. */
export async function sendCleanupReportEmail(deleted: CleanupDeletedVideo[]): Promise<void> {
  const to = process.env.CLEANUP_NOTIFY_EMAIL;
  const user = process.env.GMAIL_USER;
  const pass = process.env.GOOGLE_APP_PASSWORD;
  if (!to) throw new Error("Missing required env: CLEANUP_NOTIFY_EMAIL");
  if (!user) throw new Error("Missing required env: GMAIL_USER");
  if (!pass) throw new Error("Missing required env: GOOGLE_APP_PASSWORD");
  if (deleted.length === 0) return;

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user,
      pass,
    },
  });

  await transporter.sendMail({
    from: user,
    to,
    subject: "Snappit Video Cleanup Cron Ran",
    html: buildCleanupReportHtml(deleted),
  });
}
