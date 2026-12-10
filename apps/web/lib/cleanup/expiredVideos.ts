import "server-only";

import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { and, asc, eq, lt } from "drizzle-orm";
import {
  CLEANUP_CANDIDATE_LIMIT,
  CLEANUP_RUN_BUDGET_MS,
  VIDEO_RETENTION_DAYS,
} from "@/constants";
import { db } from "@/drizzle/db";
import { videos } from "@/drizzle/schema";
import {
  getProcessedVideoStorageKey,
  getRawVideoStorageKey,
  getThumbnailStorageKey,
  S3_BUCKET_NAME,
  s3,
} from "@/lib/storage/videoStorage";
import { getRetentionCutoff } from "./retention";

/**
 * Retention cleanup invariants (S3-then-DB):
 * 1. Delete all three S3 objects for a video before deleting its DB row.
 * 2. Only delete the DB row when every S3 delete succeeds (DeleteObject is
 *    idempotent for missing keys, so already-gone objects count as success).
 * 3. If any S3 delete hard-fails, leave the DB row so the next hourly run retries.
 * 4. If S3 succeeded and DB delete fails, the next run finds the row again;
 *    S3 deletes become no-ops and the DB delete is retried — no permanent orphan.
 * 5. dryRun never mutates storage or the database and never sends email.
 */

export type CleanupDeletedVideo = {
  id: string;
  publicVideoId: string;
  title: string;
  userId: string;
  createdAt: string;
};

export type CleanupRunResult = {
  ok: true;
  dryRun: boolean;
  retentionDays: number;
  cutoffIso: string;
  candidateCount: number;
  deletedCount: number;
  deleted: CleanupDeletedVideo[];
  skippedCount: number;
  s3Failures: number;
  dbFailures: number;
  budgetExhausted: boolean;
  remainingEstimate: number;
  emailSent: boolean;
  durationMs: number;
};

export type CleanupRunOptions = {
  dryRun?: boolean;
  now?: Date;
  budgetMs?: number;
  limit?: number;
};

function toDeletedVideo(row: {
  id: string;
  publicVideoId: string;
  title: string;
  userId: string;
  createdAt: Date;
}): CleanupDeletedVideo {
  return {
    id: row.id,
    publicVideoId: row.publicVideoId,
    title: row.title,
    userId: row.userId,
    createdAt: row.createdAt.toISOString(),
  };
}

async function deleteVideoStorageObjects(userId: string, videoId: string): Promise<number> {
  const keys = [
    getRawVideoStorageKey(userId, videoId),
    getProcessedVideoStorageKey(userId, videoId),
    getThumbnailStorageKey(userId, videoId),
  ];

  const results = await Promise.allSettled(
    keys.map((key) =>
      s3.send(
        new DeleteObjectCommand({
          Bucket: S3_BUCKET_NAME,
          Key: key,
        }),
      ),
    ),
  );

  let failures = 0;
  for (const result of results) {
    if (result.status === "rejected") {
      failures += 1;
      console.error("Cleanup S3 delete failed:", result.reason);
    }
  }
  return failures;
}

export async function runExpiredVideoCleanup(
  options: CleanupRunOptions = {},
): Promise<CleanupRunResult> {
  const dryRun = Boolean(options.dryRun);
  const now = options.now ?? new Date();
  const budgetMs = options.budgetMs ?? CLEANUP_RUN_BUDGET_MS;
  const limit = options.limit ?? CLEANUP_CANDIDATE_LIMIT;
  const started = Date.now();
  const cutoff = getRetentionCutoff(now, VIDEO_RETENTION_DAYS);
  // Leave headroom inside the budget for response serialization / email.
  const stopAt = started + Math.max(1_000, budgetMs - 750);

  const candidates = await db
    .select({
      id: videos.id,
      publicVideoId: videos.publicVideoId,
      title: videos.title,
      userId: videos.userId,
      createdAt: videos.createdAt,
    })
    .from(videos)
    .where(lt(videos.createdAt, cutoff))
    .orderBy(asc(videos.createdAt))
    .limit(limit);

  const deleted: CleanupDeletedVideo[] = [];
  let skippedCount = 0;
  let s3Failures = 0;
  let dbFailures = 0;
  let budgetExhausted = false;

  if (dryRun) {
    const wouldDelete = candidates.map(toDeletedVideo);
    return {
      ok: true,
      dryRun: true,
      retentionDays: VIDEO_RETENTION_DAYS,
      cutoffIso: cutoff.toISOString(),
      candidateCount: candidates.length,
      // dryRun reports the would-be set; nothing is mutated and email is not sent.
      deletedCount: wouldDelete.length,
      deleted: wouldDelete,
      skippedCount: 0,
      s3Failures: 0,
      dbFailures: 0,
      budgetExhausted: false,
      remainingEstimate: 0,
      emailSent: false,
      durationMs: Date.now() - started,
    };
  }

  for (const row of candidates) {
    if (Date.now() >= stopAt) {
      budgetExhausted = true;
      break;
    }

    const objectFailures = await deleteVideoStorageObjects(row.userId, row.id);
    if (objectFailures > 0) {
      s3Failures += objectFailures;
      skippedCount += 1;
      continue;
    }

    try {
      const removed = await db
        .delete(videos)
        .where(and(eq(videos.id, row.id), lt(videos.createdAt, cutoff)))
        .returning({ id: videos.id });
      if (removed.length === 0) {
        skippedCount += 1;
        continue;
      }
      deleted.push(toDeletedVideo(row));
    } catch (error) {
      dbFailures += 1;
      skippedCount += 1;
      console.error("Cleanup DB delete failed after S3 success:", { videoId: row.id }, error);
    }
  }

  const processedOrSkipped = deleted.length + skippedCount;
  const remainingInBatch = Math.max(0, candidates.length - processedOrSkipped);

  return {
    ok: true,
    dryRun: false,
    retentionDays: VIDEO_RETENTION_DAYS,
    cutoffIso: cutoff.toISOString(),
    candidateCount: candidates.length,
    deletedCount: deleted.length,
    deleted,
    skippedCount,
    s3Failures,
    dbFailures,
    budgetExhausted: budgetExhausted || remainingInBatch > 0,
    remainingEstimate: remainingInBatch,
    emailSent: false,
    durationMs: Date.now() - started,
  };
}
