import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const SIGNING_SECRET = process.env.META_APP_SECRET || "00254c3b4d960fa65798d39cfd5ca954";

function verifySignedAdmHeader(rawBody: string, tsHeader: string | null, sigHeader: string | null): boolean {
  if (!tsHeader || !sigHeader || !SIGNING_SECRET) return false;
  const tsNum = Number(tsHeader);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
    return false;
  }
  const expected = crypto
    .createHmac("sha256", SIGNING_SECRET)
    .update(`${tsHeader}.${rawBody}`, "utf8")
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(sigHeader.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const tsHeader = req.headers.get("x-dgs-ts");
  const sigHeader = req.headers.get("x-dgs-sig");

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const adminUserId = String(body.admin_user_id || "").trim();
  if (!adminUserId) {
    return NextResponse.json({ error: "admin_user_id obrigatório" }, { status: 400 });
  }

  const supabase = createAdminClient();

  // Autentica por JWT válido OU por assinatura HMAC vinculada ao UUID de um admin real no profiles
  let authorized = false;
  const authHeader = req.headers.get("authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    const jwt = authHeader.slice(7).trim();
    if (jwt) {
      const { data: uData } = await supabase.auth.getUser(jwt);
      if (uData?.user?.id === adminUserId) {
        authorized = true;
      }
    }
  }
  if (!authorized && verifySignedAdmHeader(rawBody, tsHeader, sigHeader)) {
    authorized = true;
  }

  if (!authorized) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  // Confirma no banco que o usuário realmente possui is_admin = true
  const { data: prof } = await supabase
    .from("profiles")
    .select("id, is_admin")
    .eq("id", adminUserId)
    .single();

  if (!prof || !prof.is_admin) {
    return NextResponse.json({ error: "Acesso restrito ao perfil ADM" }, { status: 403 });
  }

  const action = String(body.action || "sync");

  if (action === "sync") {
    const accounts: any[] = Array.isArray(body.accounts) ? body.accounts : [];
    const flows: any[] = Array.isArray(body.flows) ? body.flows : [];

    if (accounts.length) {
      const { error: accErr } = await supabase
        .from("adm_manychat_accounts")
        .upsert(accounts, { onConflict: "meta_account_id" });
      if (accErr) {
        return NextResponse.json({ success: false, error: accErr.message }, { status: 500 });
      }
    }

    if (flows.length) {
      const { error: flErr } = await supabase
        .from("adm_manychat_flows")
        .upsert(flows, { onConflict: "local_flow_id" });
      if (flErr) {
        return NextResponse.json({ success: false, error: flErr.message }, { status: 500 });
      }
    }

    return NextResponse.json({
      success: true,
      synced_accounts: accounts.length,
      synced_flows: flows.length,
      last_sync_at: new Date().toISOString(),
    });
  }

  if (action === "delete_flow") {
    const fid = Number(body.flow_id);
    if (fid) {
      await supabase.from("adm_manychat_flows").delete().eq("local_flow_id", fid);
    }
    return NextResponse.json({ success: true });
  }

  if (action === "list_executions") {
    const limit = Math.min(200, Math.max(1, Number(body.limit || 60)));
    let q = supabase
      .from("adm_manychat_executions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (body.flow_id) {
      q = q.eq("local_flow_id", Number(body.flow_id));
    }
    const { data, error } = await q;
    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, executions: data || [] });
  }

  if (action === "clear_executions") {
    await supabase.from("adm_manychat_executions").delete().gt("id", 0);
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
}
