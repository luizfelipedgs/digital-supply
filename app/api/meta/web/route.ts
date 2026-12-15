import { NextRequest, NextResponse } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GRAPH_VERSION = "v21.0";
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const META_APP_ID = process.env.META_APP_ID || "1389943706440877";
const META_APP_SECRET = process.env.META_APP_SECRET || "2b990df24d1437680d94895ff763ad16";
const REDIRECT_URI = "https://digitalsupply.pro/api/meta/oauth/callback";

async function requireActiveUser() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Não autenticado" }, { status: 401 }) };

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("id, status, is_admin, plan_expires_at, email")
    .eq("id", user.id)
    .maybeSingle();

  const expiredByDate =
    !profile?.is_admin && !!profile?.plan_expires_at && new Date(profile.plan_expires_at).getTime() < Date.now();
  if (!profile || (!profile.is_admin && (profile.status !== "active" || expiredByDate))) {
    return { error: NextResponse.json({ error: "Assinatura inativa ou pendente" }, { status: 403 }) };
  }

  return { user, profile, admin };
}

async function getOwnedAccount(admin: ReturnType<typeof createAdminClient>, userId: string, accountId: string) {
  const { data } = await admin
    .from("cloud_social_accounts")
    .select("id, user_id, platform, account_name, username, avatar_url, meta_access_token, meta_account_id, meta_page_id, status, updated_at")
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();
  return data;
}

export async function GET(req: NextRequest) {
  const auth = await requireActiveUser();
  if ("error" in auth && auth.error) return auth.error;
  const { user, admin } = auth;

  const action = req.nextUrl.searchParams.get("action") || "accounts";

  if (action === "accounts") {
    const { data, error } = await admin
      .from("cloud_social_accounts")
      .select("id, platform, account_name, username, avatar_url, meta_account_id, meta_page_id, status, updated_at")
      .eq("user_id", user.id)
      .eq("platform", "instagram")
      .order("updated_at", { ascending: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const seen = new Set<string>();
    const deduped = (data || []).filter((row: any) => {
      const key = String(row.meta_account_id || row.id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return NextResponse.json({ accounts: deduped });
  }

  const accountId = req.nextUrl.searchParams.get("account_id") || "";
  if (!accountId) return NextResponse.json({ error: "account_id obrigatório" }, { status: 400 });

  const acc = await getOwnedAccount(admin, user.id, accountId);
  if (!acc || !acc.meta_access_token || !acc.meta_account_id) {
    return NextResponse.json({ error: "Conta Instagram não encontrada ou sem token Meta" }, { status: 404 });
  }

  const token = acc.meta_access_token;
  const igId = acc.meta_account_id;
  const pageId = acc.meta_page_id;

  if (action === "profile_and_insights") {
    const [profileRes, pageRes, insightsRes] = await Promise.all([
      fetch(
        `${GRAPH_BASE}/${igId}?fields=id,username,name,biography,profile_picture_url,followers_count,follows_count,media_count&access_token=${encodeURIComponent(token)}`
      ).then((r) => r.json()),
      pageId && pageId !== igId
        ? fetch(
            `${GRAPH_BASE}/${pageId}?fields=id,name,instagram_business_account{id,username}&access_token=${encodeURIComponent(token)}`
          ).then((r) => r.json())
        : Promise.resolve(null),
      fetch(
        `${GRAPH_BASE}/${igId}/insights?metric=reach,profile_views,accounts_engaged&period=day&metric_type=total_value&access_token=${encodeURIComponent(token)}`
      ).then((r) => r.json()),
    ]);

    return NextResponse.json({ profile: profileRes, page: pageRes, insights: insightsRes });
  }

  if (action === "media") {
    const mediaRes = await fetch(
      `${GRAPH_BASE}/${igId}/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count&limit=12&access_token=${encodeURIComponent(token)}`
    ).then((r) => r.json());
    return NextResponse.json({ media: mediaRes });
  }

  if (action === "comments") {
    const mediaId = req.nextUrl.searchParams.get("media_id") || "";
    if (!mediaId) return NextResponse.json({ error: "media_id obrigatório" }, { status: 400 });
    const commentsRes = await fetch(
      `${GRAPH_BASE}/${mediaId}/comments?fields=id,text,username,timestamp,from,replies{id,text,username,timestamp}&limit=25&access_token=${encodeURIComponent(token)}`
    ).then((r) => r.json());
    return NextResponse.json({ comments: commentsRes });
  }

  return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
}

export async function POST(req: NextRequest) {
  const auth = await requireActiveUser();
  if ("error" in auth && auth.error) return auth.error;
  const { user, admin } = auth;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const action = String(body.action || "");

  if (action === "cleanup_expired") {
    const { data: rows } = await admin
      .from("cloud_social_accounts")
      .select("id, meta_access_token")
      .eq("user_id", user.id)
      .eq("platform", "instagram");
    let removed = 0;
    for (const row of rows || []) {
      const tok = String(row.meta_access_token || "").trim();
      let valid = false;
      if (tok) {
        try {
          const check = await fetch(`${GRAPH_BASE}/me?fields=id&access_token=${encodeURIComponent(tok)}`).then((r) => r.json());
          if (check && check.id && !check.error) valid = true;
        } catch {
          valid = false;
        }
      }
      if (!valid) {
        await admin.from("cloud_social_accounts").delete().eq("id", row.id).eq("user_id", user.id);
        removed++;
      }
    }
    return NextResponse.json({ ok: true, removed });
  }

  if (action === "oauth_exchange") {
    const code = String(body.code || "").trim();
    if (!code) return NextResponse.json({ error: "Authorization code ausente" }, { status: 400 });

    const tokenUrl =
      `${GRAPH_BASE}/oauth/access_token?` +
      new URLSearchParams({
        client_id: META_APP_ID,
        client_secret: META_APP_SECRET,
        redirect_uri: REDIRECT_URI,
        code,
      }).toString();

    const shortData = await fetch(tokenUrl).then((r) => r.json());
    if (shortData.error || !shortData.access_token) {
      return NextResponse.json(
        { error: shortData.error?.message || "Falha ao trocar código pelo token Meta" },
        { status: 400 }
      );
    }

    let longToken: string = shortData.access_token;
    try {
      const longUrl =
        `${GRAPH_BASE}/oauth/access_token?` +
        new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: META_APP_ID,
          client_secret: META_APP_SECRET,
          fb_exchange_token: longToken,
        }).toString();
      const longData = await fetch(longUrl).then((r) => r.json());
      if (longData.access_token) longToken = longData.access_token;
    } catch {
      // keep shortToken if exchange fallback is unavailable
    }

    const discoveryFields =
      "id,name,access_token,instagram_business_account{id,username,name,profile_picture_url,followers_count,media_count},connected_instagram_account{id,username,name,profile_picture_url,followers_count,media_count}";

    const pagesData = await fetch(
      `${GRAPH_BASE}/me/accounts?fields=${encodeURIComponent(discoveryFields)}&limit=50&access_token=${encodeURIComponent(longToken)}`
    ).then((r) => r.json());

    if (pagesData.error) {
      return NextResponse.json(
        { error: pagesData.error?.message || "Erro ao listar Páginas do Facebook" },
        { status: 400 }
      );
    }

    const pages: any[] = Array.isArray(pagesData.data) ? pagesData.data : [];
    const candidates: Array<{
      ig: any;
      pageId: string;
      pageName: string;
      token: string;
    }> = [];

    const pushCandidate = (ig: any, pageId: string, pageName: string, tok: string) => {
      if (!ig || !ig.id) return;
      const igId = String(ig.id);
      if (candidates.some((c) => String(c.ig.id) === igId)) return;
      candidates.push({ ig, pageId, pageName, token: tok });
    };

    for (const p of pages) {
      const pageTok = String(p.access_token || longToken);
      let ig = p.instagram_business_account || p.connected_instagram_account;
      if (!ig && p.id) {
        try {
          const pSub = await fetch(
            `${GRAPH_BASE}/${encodeURIComponent(String(p.id))}?fields=${encodeURIComponent(discoveryFields)}&access_token=${encodeURIComponent(pageTok)}`
          ).then((r) => r.json());
          ig = pSub.instagram_business_account || pSub.connected_instagram_account;
        } catch {
          // ignore fallback error
        }
      }
      pushCandidate(ig, String(p.id), String(p.name || ""), pageTok);
    }

    // Fallback via /me/businesses -> owned_pages & instagram_accounts
    if (candidates.length === 0) {
      try {
        const bizRes = await fetch(
          `${GRAPH_BASE}/me/businesses?fields=id,name&access_token=${encodeURIComponent(longToken)}`
        ).then((r) => r.json());
        const businesses: any[] = Array.isArray(bizRes.data) ? bizRes.data : [];
        for (const b of businesses) {
          if (!b.id) continue;
          const ownedPagesRes = await fetch(
            `${GRAPH_BASE}/${encodeURIComponent(String(b.id))}/owned_pages?fields=${encodeURIComponent(discoveryFields)}&limit=50&access_token=${encodeURIComponent(longToken)}`
          ).then((r) => r.json());
          for (const op of Array.isArray(ownedPagesRes.data) ? ownedPagesRes.data : []) {
            const ig = op.instagram_business_account || op.connected_instagram_account;
            pushCandidate(ig, String(op.id), String(op.name || b.name || ""), String(op.access_token || longToken));
          }
          if (candidates.length === 0) {
            const bizIgRes = await fetch(
              `${GRAPH_BASE}/${encodeURIComponent(String(b.id))}/instagram_accounts?fields=id,username,name,profile_picture_url,followers_count,media_count&access_token=${encodeURIComponent(longToken)}`
            ).then((r) => r.json());
            for (const ig of Array.isArray(bizIgRes.data) ? bizIgRes.data : []) {
              pushCandidate(ig, String(b.id), String(b.name || "Business Portfolio"), longToken);
            }
          }
        }
      } catch {
        // ignore business fallback errors
      }
    }

    // Fallback via debug_token granular_scopes (Facebook Login for Business)
    let debugGranularCount = 0;
    if (candidates.length === 0) {
      try {
        const appTok = `${META_APP_ID}|${META_APP_SECRET}`;
        const dbg = await fetch(
          `${GRAPH_BASE}/debug_token?input_token=${encodeURIComponent(longToken)}&access_token=${encodeURIComponent(appTok)}`
        ).then((r) => r.json());
        const dbgData = dbg.data || {};
        const granularIds = new Set<string>();
        if (dbgData.profile_id) granularIds.add(String(dbgData.profile_id));
        for (const gs of Array.isArray(dbgData.granular_scopes) ? dbgData.granular_scopes : []) {
          for (const tid of Array.isArray(gs.target_ids) ? gs.target_ids : []) {
            granularIds.add(String(tid));
          }
        }
        debugGranularCount = granularIds.size;
        for (const gid of Array.from(granularIds)) {
          let resolvedAsPage = false;
          try {
            const gRes = await fetch(
              `${GRAPH_BASE}/${encodeURIComponent(gid)}?fields=${encodeURIComponent(discoveryFields)}&access_token=${encodeURIComponent(longToken)}`
            ).then((r) => r.json());
            const ig = gRes.instagram_business_account || gRes.connected_instagram_account;
            if (ig && ig.id) {
              resolvedAsPage = true;
              pushCandidate(ig, String(gRes.id || gid), String(gRes.name || ""), String(gRes.access_token || longToken));
            }
          } catch {
            // ignore page probe error
          }
          if (resolvedAsPage) continue;

          try {
            const igDirect = await fetch(
              `${GRAPH_BASE}/${encodeURIComponent(gid)}?fields=id,username,name,profile_picture_url,followers_count,follows_count,media_count&access_token=${encodeURIComponent(longToken)}`
            ).then((r) => r.json());
            if (igDirect && igDirect.id && igDirect.username && ("media_count" in igDirect || "followers_count" in igDirect)) {
              pushCandidate(igDirect, String(dbgData.profile_id || gid), String(igDirect.name || igDirect.username), longToken);
            }
          } catch {
            // ignore direct IG probe error
          }
        }
      } catch {
        // ignore debug_token fallback
      }
    }

    const connectedAccounts: any[] = [];

    for (const item of candidates) {
      const ig = item.ig;
      const igId = String(ig.id);
      const pageId = item.pageId;
      const tokenToSave = item.token;
      const username = ig.username ? `@${String(ig.username).replace(/^@/, "")}` : igId;
      const accountName = String(ig.name || item.pageName || username);
      const avatarUrl = String(ig.profile_picture_url || "");

      const { data: existing } = await admin
        .from("cloud_social_accounts")
        .select("id")
        .eq("user_id", user.id)
        .eq("platform", "instagram")
        .eq("meta_account_id", igId)
        .maybeSingle();

      const payload = {
        user_id: user.id,
        platform: "instagram",
        account_name: accountName,
        username,
        avatar_url: avatarUrl,
        meta_access_token: tokenToSave,
        meta_account_id: igId,
        meta_page_id: pageId,
        status: "connected",
        updated_at: new Date().toISOString(),
      };

      if (existing?.id) {
        await admin.from("cloud_social_accounts").update(payload).eq("id", existing.id);
      } else {
        await admin.from("cloud_social_accounts").insert(payload);
      }

      connectedAccounts.push({
        meta_account_id: igId,
        meta_page_id: pageId,
        page_name: item.pageName,
        username,
        account_name: accountName,
        followers_count: ig.followers_count || 0,
      });
    }

    return NextResponse.json({
      ok: true,
      pages: pages.map((p) => ({ id: p.id, name: p.name, has_ig: !!p.instagram_business_account })),
      connected_accounts: connectedAccounts,
      debug_granular_count: debugGranularCount,
    });
  }

  const accountId = String(body.account_id || "");
  if (!accountId) return NextResponse.json({ error: "account_id obrigatório" }, { status: 400 });

  const acc = await getOwnedAccount(admin, user.id, accountId);
  if (!acc) return NextResponse.json({ error: "Conta não encontrada" }, { status: 404 });

  if (action === "disconnect") {
    await admin.from("cloud_social_accounts").delete().eq("id", acc.id).eq("user_id", user.id);
    return NextResponse.json({ ok: true });
  }

  const token = acc.meta_access_token || "";
  const igId = acc.meta_account_id || "";
  const pageId = acc.meta_page_id || "";

  if (action === "publish_media") {
    const mediaUrl = String(body.media_url || "").trim();
    const caption = String(body.caption || "").trim();
    const mediaType = String(body.media_type || "IMAGE").toUpperCase();
    if (!mediaUrl) return NextResponse.json({ error: "URL da mídia (https://) obrigatória" }, { status: 400 });

    const containerParams = new URLSearchParams({ access_token: token, caption });
    if (mediaType === "REELS") {
      containerParams.set("media_type", "REELS");
      containerParams.set("video_url", mediaUrl);
    } else {
      containerParams.set("image_url", mediaUrl);
    }

    const createRes = await fetch(`${GRAPH_BASE}/${igId}/media`, {
      method: "POST",
      body: containerParams,
    }).then((r) => r.json());

    if (createRes.error || !createRes.id) {
      return NextResponse.json({ error: createRes.error?.message || "Erro ao criar container de mídia" }, { status: 400 });
    }

    const creationId = String(createRes.id);
    // Poll briefly so image/short reel containers finish before publish
    for (let i = 0; i < 10; i++) {
      const st = await fetch(
        `${GRAPH_BASE}/${creationId}?fields=status_code,status&access_token=${encodeURIComponent(token)}`
      ).then((r) => r.json());
      if (st.status_code === "FINISHED" || st.status_code === "PUBLISHED") break;
      if (st.status_code === "ERROR") {
        return NextResponse.json({ error: `Falha no processamento da mídia pela Meta: ${st.status || "ERROR"}` }, { status: 400 });
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    const pubRes = await fetch(`${GRAPH_BASE}/${igId}/media_publish`, {
      method: "POST",
      body: new URLSearchParams({ creation_id: creationId, access_token: token }),
    }).then((r) => r.json());

    if (pubRes.error) {
      return NextResponse.json({ error: pubRes.error?.message || "Erro ao publicar mídia" }, { status: 400 });
    }
    return NextResponse.json({ ok: true, id: pubRes.id });
  }

  if (action === "reply_comment") {
    const commentId = String(body.comment_id || "").trim();
    const message = String(body.message || "").trim();
    if (!commentId || !message) return NextResponse.json({ error: "comment_id e message obrigatórios" }, { status: 400 });

    const res = await fetch(`${GRAPH_BASE}/${commentId}/replies`, {
      method: "POST",
      body: new URLSearchParams({ message, access_token: token }),
    }).then((r) => r.json());

    if (res.error) return NextResponse.json({ error: res.error?.message || "Erro ao responder comentário" }, { status: 400 });
    return NextResponse.json({ ok: true, reply: res });
  }

  if (action === "send_dm") {
    const commentId = String(body.comment_id || "").trim();
    const messageText = String(body.message || "").trim();
    if (!igId || !commentId || !messageText) {
      return NextResponse.json({ error: "ig_id, comment_id e message obrigatórios" }, { status: 400 });
    }

    const dmRes = await fetch(`${GRAPH_BASE}/${encodeURIComponent(igId)}/messages?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { comment_id: commentId },
        message: { text: messageText },
      }),
    }).then((r) => r.json());

    if (dmRes.error) return NextResponse.json({ error: dmRes.error?.message || "Erro ao enviar Direct" }, { status: 400 });
    return NextResponse.json({ ok: true, dm: dmRes });
  }

  return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
}
