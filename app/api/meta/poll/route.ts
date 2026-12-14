import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { runCloudManychatPoll } from "@/lib/meta/manychat-executor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const WORKER_SECRET = process.env.DGS_CLOUD_WORKER_SECRET || "dgs_cloud_worker_24h_secret_key_2026";
const META_APP_SECRET = process.env.META_APP_SECRET || "00254c3b4d960fa65798d39cfd5ca954";

function isAuthorized(req: NextRequest): boolean {
  const auth = req.headers.get("authorization") || "";
  const workerHdr = req.headers.get("x-worker-secret") || "";
  const querySecret = req.nextUrl.searchParams.get("secret") || "";

  const accepted = new Set(
    [process.env.CRON_SECRET, WORKER_SECRET, META_APP_SECRET].filter(
      (v): v is string => Boolean(v && v.trim())
    )
  );

  if (auth.startsWith("Bearer ") && accepted.has(auth.slice(7).trim())) return true;
  if (workerHdr && accepted.has(workerHdr.trim())) return true;
  if (querySecret && accepted.has(querySecret.trim())) return true;
  return false;
}

async function handlePoll(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  let cutoffMinutes = 15;
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (body && typeof body.cutoff_minutes === "number") {
        cutoffMinutes = body.cutoff_minutes;
      }
    } catch {
      // Optional JSON body
    }
  } else {
    const qMin = Number(req.nextUrl.searchParams.get("cutoff_minutes"));
    if (Number.isFinite(qMin) && qMin > 0) cutoffMinutes = qMin;
  }

  const supabase = createAdminClient();
  const result = await runCloudManychatPoll(supabase, { cutoffMinutes });
  return NextResponse.json({ ok: true, ...result });
}

export async function GET(req: NextRequest) {
  return handlePoll(req);
}

export async function POST(req: NextRequest) {
  return handlePoll(req);
}
