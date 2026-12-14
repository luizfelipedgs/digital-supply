import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GRAPH_VERSION = "v21.0";
const VERIFY_TOKEN = process.env.META_WEBHOOK_VERIFY_TOKEN || "dgs_manychat_2026_adm";
const META_APP_SECRET = process.env.META_APP_SECRET || "2f2df33685ba9c35226efe91f1d38658";

type FlowNode = {
  id: string;
  type: string;
  title?: string;
  data?: Record<string, any>;
};

type FlowEdge = {
  id: string;
  fromNode: string;
  fromPort?: string;
  toNode: string;
};

type AccountRow = {
  local_account_id: number;
  name: string;
  username: string;
  meta_account_id: string;
  meta_page_id: string;
  page_access_token: string;
  is_direct_instagram: boolean;
};

type FlowRow = {
  local_flow_id: number;
  name: string;
  account_id: number | null;
  meta_account_id: string;
  is_active: boolean;
  trigger_type: string;
  target_media_id: string;
  keywords: string;
  match_mode: string;
  nodes_json: FlowNode[];
  edges_json: FlowEdge[];
  trigger_count: number;
};

function verifyHubSignature(rawBody: string, signatureHeader: string | null): boolean {
  if (!signatureHeader || !META_APP_SECRET) return true;
  if (!signatureHeader.startsWith("sha256=")) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", META_APP_SECRET).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function renderVars(text: string, ctx: Record<string, any>): string {
  if (!text) return "";
  const username = String(ctx.username || "amigo").replace(/^@/, "");
  const firstName = String(ctx.first_name || username).split(" ")[0];
  const commentText = String(ctx.text || "");
  return text
    .replace(/\{\{username\}\}/g, `@${username}`)
    .replace(/\{\{user\}\}/g, username)
    .replace(/\{\{first_name\}\}/g, firstName)
    .replace(/\{\{comment_text\}\}/g, commentText);
}

function matchesKeywords(text: string, keywordsRaw: string, matchMode: string): boolean {
  if (matchMode === "any" || !(keywordsRaw || "").trim()) return true;
  const clean = (text || "").trim().toLowerCase();
  if (!clean) return false;
  const kws = keywordsRaw
    .replace(/\n/g, ",")
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  if (!kws.length) return true;
  if (matchMode === "exact") return kws.some((k) => clean === k);
  return kws.some((k) => clean.includes(k));
}

function findNextNodes(edges: FlowEdge[], fromNode: string, fromPort = "out"): string[] {
  return (edges || [])
    .filter((e) => String(e.fromNode) === String(fromNode) && String(e.fromPort || "out") === String(fromPort) && e.toNode)
    .map((e) => String(e.toNode));
}

function buildMetaMessagePayload(nodeType: string, ndata: Record<string, any>, ctx: Record<string, any>, allowTemplates = true) {
  const rawText = ndata.text || ndata.title || "";
  const text = renderVars(rawText, ctx).trim();
  const buttons: any[] = Array.isArray(ndata.buttons) ? ndata.buttons : [];

  const cleanButtons: any[] = [];
  buttons.slice(0, 3).forEach((b, idx) => {
    const bTitle = renderVars(String(b.title || "Abrir"), ctx).slice(0, 20);
    const bType = b.type || "web_url";
    if (bType === "web_url" && String(b.url || "").trim()) {
      let url = renderVars(String(b.url).trim(), ctx);
      if (!/^https?:\/\//i.test(url)) url = "https://" + url;
      cleanButtons.push({ type: "web_url", url, title: bTitle });
    } else if (bType === "postback") {
      const pid = String(b.id || `btn_${idx}`);
      cleanButtons.push({ type: "postback", title: bTitle, payload: `DGS_BTN:${pid}` });
    }
  });

  if (allowTemplates && nodeType === "dm_card") {
    const elem: Record<string, any> = {
      title: renderVars(String(ndata.title || "Conteúdo Especial"), ctx).slice(0, 80),
    };
    if (String(ndata.subtitle || "").trim()) elem.subtitle = renderVars(String(ndata.subtitle), ctx).slice(0, 80);
    if (String(ndata.image_url || "").trim()) elem.image_url = String(ndata.image_url).trim();
    if (cleanButtons.length) elem.buttons = cleanButtons;
    return {
      attachment: {
        type: "template",
        payload: { template_type: "generic", elements: [elem] },
      },
    };
  }

  if (allowTemplates && cleanButtons.length) {
    return {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text: (text || "Confira abaixo:").slice(0, 640),
          buttons: cleanButtons,
        },
      },
    };
  }

  const lines: string[] = text ? [text] : [];
  for (const b of buttons) {
    if (b.type === "web_url" && String(b.url || "").trim()) {
      lines.push(`👉 ${b.title || "Acessar"}: ${String(b.url).trim()}`);
    }
  }
  return { text: (lines.join("\n\n") || "Olá!").slice(0, 1000) };
}

async function replyCommentMeta(acc: AccountRow, commentId: string, message: string) {
  const baseUrl = acc.is_direct_instagram
    ? `https://graph.instagram.com/${GRAPH_VERSION}`
    : `https://graph.facebook.com/${GRAPH_VERSION}`;
  const form = new URLSearchParams({ message, access_token: acc.page_access_token });
  const resp = await fetch(`${baseUrl}/${encodeURIComponent(commentId)}/replies`, {
    method: "POST",
    body: form,
  });
  const data = await resp.json().catch(() => ({}));
  if (data.error) return { success: false, error: data.error.message || "Erro ao responder comentário" };
  return { success: true, reply_id: data.id || "" };
}

async function sendDmMeta(acc: AccountRow, recipient: Record<string, string>, nodeType: string, ndata: Record<string, any>, ctx: Record<string, any>) {
  const baseUrl = acc.is_direct_instagram
    ? `https://graph.instagram.com/${GRAPH_VERSION}`
    : `https://graph.facebook.com/${GRAPH_VERSION}`;
  const endpoint = acc.is_direct_instagram
    ? `${baseUrl}/me/messages`
    : `${baseUrl}/${encodeURIComponent(acc.meta_account_id)}/messages`;

  const msgObj = buildMetaMessagePayload(nodeType, ndata, ctx, true);
  const url = `${endpoint}?access_token=${encodeURIComponent(acc.page_access_token)}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipient, message: msgObj }),
  });
  const data = await resp.json().catch(() => ({}));

  if (data.error && "attachment" in msgObj) {
    const errTxt = String(data.error.message || "").toLowerCase();
    const isTplRejection =
      (errTxt.includes("template") || errTxt.includes("attachment") || errTxt.includes("button") || errTxt.includes("unsupported") || errTxt.includes("invalid url")) &&
      !errTxt.includes("permission");
    if (isTplRejection) {
      const fbMsg = buildMetaMessagePayload(nodeType, ndata, ctx, false);
      const resp2 = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipient, message: fbMsg }),
      });
      const data2 = await resp2.json().catch(() => ({}));
      if (!data2.error) return { success: true, message_id: data2.message_id || "", fallback_text: true };
      return { success: false, error: data2.error.message || data.error.message || "Erro DM" };
    }
  }

  if (data.error) return { success: false, error: data.error.message || "Erro ao enviar DM na Meta" };
  return { success: true, message_id: data.message_id || "" };
}

async function executeCloudFlow(
  supabase: ReturnType<typeof createAdminClient>,
  flow: FlowRow,
  acc: AccountRow,
  ctx: Record<string, any>,
  startNodeId?: string
) {
  const nodes: FlowNode[] = Array.isArray(flow.nodes_json) ? flow.nodes_json : [];
  const edges: FlowEdge[] = Array.isArray(flow.edges_json) ? flow.edges_json : [];
  const nodesMap = new Map<string, FlowNode>(nodes.filter((n) => n?.id).map((n) => [String(n.id), n]));

  let queueIds: string[] = [];
  if (startNodeId && nodesMap.has(startNodeId)) {
    queueIds = [startNodeId];
  } else {
    const trig = nodes.find((n) => n.type === "trigger");
    if (!trig) return { status: "failed", actions: [], error: "Gatilho não encontrado no fluxo." };
    queueIds = findNextNodes(edges, String(trig.id), "out");
  }

  const visited = new Set<string>();
  const actions: any[] = [];
  let hasErrors = false;
  let firstError = "";

  while (queueIds.length && visited.size < 25) {
    const nid = String(queueIds.shift()!);
    if (visited.has(nid) || !nodesMap.has(nid)) continue;
    visited.add(nid);

    const node = nodesMap.get(nid)!;
    const ntype = node.type || "";
    const ndata = node.data || {};

    if (ntype === "comment_reply") {
      let variants = String(ndata.variations || "")
        .split("|")
        .map((v) => v.trim())
        .filter(Boolean);
      if (!variants.length && ndata.text) {
        variants = String(ndata.text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      }
      const chosen = variants.length ? renderVars(variants[Math.floor(Math.random() * variants.length)], ctx) : "";
      if (chosen && ctx.comment_id) {
        const res = await replyCommentMeta(acc, String(ctx.comment_id), chosen);
        if (!res.success) {
          hasErrors = true;
          firstError = firstError || res.error;
        }
        actions.push({
          node_id: nid,
          type: "comment_reply",
          label: node.title || "Responder Comentário",
          preview: chosen,
          status: res.success ? "ok" : "error",
          error: res.error || "",
        });
      }
      queueIds.push(...findNextNodes(edges, nid, "out"));
    } else if (ntype === "dm_message" || ntype === "dm_card") {
      const buttons: any[] = Array.isArray(ndata.buttons) ? ndata.buttons : [];
      const renderedText = renderVars(ndata.text || ndata.title || "", ctx);
      const renderedBtns = buttons.map((b) => ({
        id: b.id,
        title: renderVars(String(b.title || ""), ctx),
        type: b.type || "web_url",
        url: renderVars(String(b.url || ""), ctx),
      }));

      let recipient: Record<string, string> = {};
      if (ctx.ig_user_id && (ctx.event_type === "dm" || ctx.private_reply_sent)) {
        recipient = { id: String(ctx.ig_user_id) };
      } else if (ctx.comment_id) {
        recipient = { comment_id: String(ctx.comment_id) };
      } else if (ctx.ig_user_id) {
        recipient = { id: String(ctx.ig_user_id) };
      }

      if (Object.keys(recipient).length) {
        const res = await sendDmMeta(acc, recipient, ntype, ndata, ctx);
        if (res.success && recipient.comment_id) ctx.private_reply_sent = true;
        if (!res.success) {
          hasErrors = true;
          firstError = firstError || res.error;
        }
        actions.push({
          node_id: nid,
          type: ntype,
          label: node.title || "Mensagem Direct",
          preview: renderedText,
          buttons: renderedBtns,
          status: res.success ? "ok" : "error",
          error: res.error || "",
        });
      }

      const hasPostbackBranch = buttons.some(
        (b) => b.type === "postback" && findNextNodes(edges, nid, `btn:${b.id}`).length > 0
      );
      if (hasPostbackBranch && ctx.ig_user_id) {
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        await supabase.from("adm_manychat_sessions").upsert(
          {
            meta_account_id: acc.meta_account_id,
            ig_user_id: String(ctx.ig_user_id),
            ig_username: String(ctx.username || ""),
            local_flow_id: flow.local_flow_id,
            current_node_id: nid,
            context_json: { username: ctx.username || "", text: ctx.text || "" },
            expires_at: expiresAt,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "meta_account_id,ig_user_id" }
        );
      }

      queueIds.push(...findNextNodes(edges, nid, "out"));
    } else if (ntype === "delay") {
      const secs = Math.max(1, Math.min(8, Number(ndata.seconds || 3)));
      await new Promise((resolve) => setTimeout(resolve, secs * 1000));
      actions.push({
        node_id: nid,
        type: "delay",
        label: node.title || "Aguardar",
        preview: `Aguardou ${secs}s`,
        status: "ok",
      });
      queueIds.push(...findNextNodes(edges, nid, "out"));
    } else if (ntype === "condition") {
      const ruleType = ndata.rule_type || "keyword_contains";
      const ruleVal = String(ndata.value || "").trim().toLowerCase();
      const txtLower = String(ctx.text || "").toLowerCase();
      let passed = true;
      if (ruleType === "keyword_contains") {
        const kws = ruleVal.split(",").map((k) => k.trim()).filter(Boolean);
        passed = kws.length ? kws.some((k) => txtLower.includes(k)) : true;
      } else if (ruleType === "has_mention") {
        passed = txtLower.includes("@");
      } else if (ruleType === "min_length") {
        passed = txtLower.length >= (Number(ruleVal) || 3);
      }
      actions.push({
        node_id: nid,
        type: "condition",
        label: node.title || "Condição",
        preview: `Resultado: ${passed ? "SIM" : "NÃO"}`,
        status: "ok",
      });
      queueIds.push(...findNextNodes(edges, nid, passed ? "true" : "false"));
    } else {
      queueIds.push(...findNextNodes(edges, nid, "out"));
    }
  }

  const status =
    hasErrors && actions.some((a) => a.status === "ok")
      ? "partial"
      : hasErrors
      ? "failed"
      : "success";

  return { status, actions, error: firstError };
}

async function resolveIgUsername(acc: AccountRow, igUserId: string): Promise<string> {
  if (!igUserId) return "amigo";
  try {
    const resp = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(igUserId)}?fields=username,name&access_token=${encodeURIComponent(acc.page_access_token)}`
    );
    const data = await resp.json().catch(() => ({}));
    return String(data.username || data.name || "amigo").replace(/^@/, "");
  } catch {
    return "amigo";
  }
}

async function recordAndBump(
  supabase: ReturnType<typeof createAdminClient>,
  flow: FlowRow,
  acc: AccountRow,
  eventType: string,
  externalEventId: string,
  mediaId: string,
  igUserId: string,
  igUsername: string,
  inputText: string,
  res: { status: string; actions: any[]; error: string }
) {
  await supabase.from("adm_manychat_executions").upsert(
    {
      local_flow_id: flow.local_flow_id,
      meta_account_id: acc.meta_account_id,
      event_type: eventType,
      external_event_id: externalEventId,
      media_id: mediaId,
      ig_user_id: igUserId,
      ig_username: igUsername,
      input_text: inputText,
      status: res.status,
      actions_json: res.actions,
      error_message: res.error || "",
    },
    { onConflict: "local_flow_id,external_event_id", ignoreDuplicates: true }
  );

  await supabase
    .from("adm_manychat_flows")
    .update({
      trigger_count: (flow.trigger_count || 0) + 1,
      last_triggered_at: new Date().toISOString(),
    })
    .eq("local_flow_id", flow.local_flow_id);
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const mode = sp.get("hub.mode");
  const token = sp.get("hub.verify_token");
  const challenge = sp.get("hub.challenge") ?? "";

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  return NextResponse.json({ error: "Verify token inválido" }, { status: 403 });
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const sig = req.headers.get("x-hub-signature-256");
  const sigOk = verifyHubSignature(rawBody, sig);

  let payload: any = {};
  let parseOk = true;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    parseOk = false;
  }

  const supabase = createAdminClient();
  const entries: any[] = parseOk && Array.isArray(payload.entry) ? payload.entry : [];
  const entryIds = entries.map((e) => String(e?.id || "")).filter(Boolean).join(",");

  // Registra chegada do webhook para diagnóstico ADM
  try {
    await supabase.from("adm_manychat_webhook_logs").insert({
      signature_valid: sigOk,
      object_type: String(payload?.object || ""),
      entry_ids: entryIds,
      summary: !sigOk ? "sig_invalid" : !parseOk ? "json_invalid" : "received",
      raw_payload: parseOk ? payload : { raw: rawBody.slice(0, 1000) },
    });
  } catch {
    // non-fatal
  }

  if (!sigOk) {
    return NextResponse.json({ error: "Assinatura X-Hub-Signature-256 inválida" }, { status: 401 });
  }
  if (!parseOk) {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  let processed = 0;

  for (const entry of entries) {
    const entryId = String(entry.id || "");
    if (!entryId) continue;

    // Localiza conta ADM pelo meta_account_id ou meta_page_id
    const { data: accRows } = await supabase
      .from("adm_manychat_accounts")
      .select("*")
      .or(`meta_account_id.eq.${entryId},meta_page_id.eq.${entryId}`)
      .limit(1);

    const acc = (accRows && accRows[0]) as AccountRow | undefined;
    if (!acc || !acc.page_access_token) continue;

    const ownUsername = String(acc.username || "").replace(/^@/, "").toLowerCase();

    const { data: flows } = await supabase
      .from("adm_manychat_flows")
      .select("*")
      .eq("meta_account_id", acc.meta_account_id)
      .eq("is_active", true);

    const activeFlows = (flows || []) as FlowRow[];
    if (!activeFlows.length) continue;

    // 1. EVENTOS DE COMENTÁRIOS
    const changes: any[] = Array.isArray(entry.changes) ? entry.changes : [];
    for (const ch of changes) {
      if (ch.field !== "comments") continue;
      const val = ch.value || {};
      const commentId = String(val.id || "");
      const text = String(val.text || "").trim();
      const mediaId = String(val.media?.id || val.media_id || "");
      const fromId = String(val.from?.id || "");
      const fromUser = String(val.from?.username || "").replace(/^@/, "");

      if (!commentId || val.parent_id) continue;
      if (fromId === acc.meta_account_id || (ownUsername && fromUser.toLowerCase() === ownUsername)) continue;

      for (const flow of activeFlows) {
        if (!["comment_keyword", "comment_any"].includes(flow.trigger_type)) continue;
        if (flow.target_media_id && flow.target_media_id !== "ALL" && flow.target_media_id !== mediaId) continue;

        const mode = flow.trigger_type === "comment_any" ? "any" : flow.match_mode || "contains";
        if (!matchesKeywords(text, flow.keywords || "", mode)) continue;

        const { data: existing } = await supabase
          .from("adm_manychat_executions")
          .select("id")
          .eq("local_flow_id", flow.local_flow_id)
          .eq("external_event_id", commentId)
          .limit(1);
        if (existing && existing.length > 0) continue;

        const ctx = {
          event_type: "comment",
          comment_id: commentId,
          media_id: mediaId,
          ig_user_id: fromId,
          username: fromUser || "amigo",
          text,
        };
        const res = await executeCloudFlow(supabase, flow, acc, ctx);
        await recordAndBump(supabase, flow, acc, "comment", commentId, mediaId, fromId, fromUser, text, res);
        processed++;
      }
    }

    // 2. EVENTOS DE MENSAGENS DIRECT & CLIQUES EM BOTÃO (POSTBACK)
    const messaging: any[] = Array.isArray(entry.messaging) ? entry.messaging : [];
    for (const m of messaging) {
      const senderId = String(m.sender?.id || "");
      if (!senderId || senderId === acc.meta_account_id || m.message?.is_echo) continue;

      const postbackPayload = m.postback?.payload ? String(m.postback.payload) : "";
      const msgText = String(m.message?.text || "").trim();
      const midMsg = String(m.message?.mid || (m.postback ? `pb_${senderId}_${m.timestamp || Date.now()}` : ""));
      if (!midMsg) continue;

      // 2A. Verifica sessão aberta aguardando clique/resposta de botão
      const { data: sessRows } = await supabase
        .from("adm_manychat_sessions")
        .select("*")
        .eq("meta_account_id", acc.meta_account_id)
        .eq("ig_user_id", senderId)
        .gt("expires_at", new Date().toISOString())
        .limit(1);

      const activeSess = sessRows && sessRows[0];
      if (activeSess) {
        const branchFlow = activeFlows.find((f) => f.local_flow_id === activeSess.local_flow_id);
        if (branchFlow) {
          const curNode = (branchFlow.nodes_json || []).find((n) => String(n.id) === String(activeSess.current_node_id));
          const btns: any[] = curNode?.data?.buttons || [];
          let matchedBtn: any = null;
          if (postbackPayload.startsWith("DGS_BTN:")) {
            const targetBtnId = postbackPayload.slice("DGS_BTN:".length);
            matchedBtn = btns.find((b) => String(b.id) === targetBtnId);
          } else if (msgText) {
            matchedBtn = btns.find(
              (b) => b.type === "postback" && msgText.toLowerCase().includes(String(b.title || "").trim().toLowerCase())
            );
          }

          if (matchedBtn) {
            const targets = findNextNodes(branchFlow.edges_json || [], String(curNode!.id), `btn:${matchedBtn.id}`);
            if (targets.length) {
              await supabase
                .from("adm_manychat_sessions")
                .delete()
                .eq("meta_account_id", acc.meta_account_id)
                .eq("ig_user_id", senderId);
              const uname = activeSess.ig_username || (await resolveIgUsername(acc, senderId));
              const ctx = {
                event_type: "dm",
                ig_user_id: senderId,
                username: uname,
                text: msgText || matchedBtn.title || "",
              };
              const res = await executeCloudFlow(supabase, branchFlow, acc, ctx, targets[0]);
              await recordAndBump(supabase, branchFlow, acc, "dm_branch", midMsg, "", senderId, uname, ctx.text, res);
              processed++;
              continue;
            }
          }
        }
      }

      if (!msgText) continue;

      // 2B. Gatilho novo por mensagem recebida no Direct
      for (const flow of activeFlows) {
        if (!["dm_keyword", "dm_any"].includes(flow.trigger_type)) continue;
        const mode = flow.trigger_type === "dm_any" ? "any" : flow.match_mode || "contains";
        if (!matchesKeywords(msgText, flow.keywords || "", mode)) continue;

        const { data: existing } = await supabase
          .from("adm_manychat_executions")
          .select("id")
          .eq("local_flow_id", flow.local_flow_id)
          .eq("external_event_id", midMsg)
          .limit(1);
        if (existing && existing.length > 0) continue;

        const uname = await resolveIgUsername(acc, senderId);
        const ctx = { event_type: "dm", ig_user_id: senderId, username: uname, text: msgText };
        const res = await executeCloudFlow(supabase, flow, acc, ctx);
        await recordAndBump(supabase, flow, acc, "dm", midMsg, "", senderId, uname, msgText, res);
        processed++;
      }
    }
  }

  return NextResponse.json({ ok: true, processed });
}
