import { NextRequest, NextResponse } from "next/server";
import aj, { shield, slidingWindow } from "@/lib/arcjet";
import { verifyCleanupBearerToken } from "@/lib/cleanup/auth";
import { runExpiredVideoCleanup } from "@/lib/cleanup/expiredVideos";
import { sendCleanupReportEmail } from "@/lib/cleanup/notify";

export const runtime = "nodejs";
/** Allow a little headroom above the soft ~5s cleanup budget. */
export const maxDuration = 15;

/**
 * Strict limit for an hourly cron: a handful of requests per minute.
 * Applied before Bearer auth so secret brute-force cannot overload the route.
 */
const rateLimit = aj
  .withRule(shield({ mode: "LIVE" }))
  .withRule(slidingWindow({ mode: "LIVE", interval: "1m", max: 5 }));

async function resolveDryRun(request: NextRequest): Promise<boolean> {
  const query = request.nextUrl.searchParams.get("dryRun");
  if (query === "1" || query === "true") return true;

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return false;

  try {
    const body = (await request.json()) as { dryRun?: unknown };
    return body?.dryRun === true;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  try {
    const decision = await rateLimit.protect(request);
    if (decision.isDenied()) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    if (!verifyCleanupBearerToken(request.headers.get("authorization"))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const dryRun = await resolveDryRun(request);
    const result = await runExpiredVideoCleanup({ dryRun });

    let emailSent = false;
    if (!dryRun && result.deletedCount > 0) {
      try {
        await sendCleanupReportEmail(result.deleted);
        emailSent = true;
      } catch (error) {
        console.error("Cleanup notification email failed:", error);
        return NextResponse.json(
          {
            ...result,
            emailSent: false,
            emailError: "Failed to send cleanup notification email",
          },
          { status: 200 },
        );
      }
    }

    return NextResponse.json({ ...result, emailSent });
  } catch (error) {
    console.error("Cleanup route failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
