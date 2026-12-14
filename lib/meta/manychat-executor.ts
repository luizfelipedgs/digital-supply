import { createAdminClient } from "@/lib/supabase/server";

export const GRAPH_VERSION = "v21.0";

export type FlowNode = {
  id: string;
  type: string;
  title?: string;
  data?: Record<string, any>;
};

export type FlowEdge = {
  id: string;
  fromNode: string;
  fromPort?: string;
  toNode: string;
};

export type AccountRow = {
  local_account_id: number;
  name: string;
  username: string;
  meta_account_id: string;
  meta_page_id: string;
  page_access_token: string;
  is_direct_instagram: boolean;
  is_active?: boolean;
};

export type FlowRow = {
  local_flow_id: number;
  name: string;
  account_id: number | null;
  meta_account_id: string;
  is_active: boolean;
  trigger_type: string;
  target_media_id: string;
  keywords: string;
  match_mode: string;
  repeat_mode?: string | null;
  nodes_json: FlowNode[];
  edges_json: FlowEdge[];
  trigger_count: number;
  updated_at?: string | null;
};

export function renderVars(text: string, ctx: Record<string, any>): string {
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

export function matchesKeywords(text: string, keywordsRaw: string, matchMode: string): boolean {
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

export function findNextNodes(edges: FlowEdge[], fromNode: string, fromPort = "out"): string[] {
  return (edges || [])
    .filter(
      (e) =>
        String(e.fromNode) === String(fromNode) &&
        String(e.fromPort || "out") === String(fromPort) &&
        e.toNode
    )
    .map((e) => String(e.toNode));
}

export function buildMetaMessagePayload(
  nodeType: string,
  ndata: Record<string, any>,
  ctx: Record<string, any>,
  allowTemplates = true
) {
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
    if (String(ndata.subtitle || "").trim()) {
      elem.subtitle = renderVars(String(ndata.subtitle), ctx).slice(0, 80);
    }
    if (String(ndata.image_url || "").trim()) {
      elem.image_url = String(ndata.image_url).trim();
    }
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

export async function replyCommentMeta(acc: AccountRow, commentId: string, message: string) {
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

export async function sendDmMeta(
  acc: AccountRow,
  recipient: Record<string, string>,
  nodeType: string,
  ndata: Record<string, any>,
  ctx: Record<string, any>
) {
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
      (errTxt.includes("template") ||
        errTxt.includes("attachment") ||
        errTxt.includes("button") ||
        errTxt.includes("unsupported") ||
        errTxt.includes("invalid url")) &&
      !errTxt.includes("permission");
    if (isTplRejection) {
      const fbMsg = buildMetaMessagePayload(nodeType, ndata, ctx, false);
      const resp2 = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipient, message: fbMsg }),
      });
      const data2 = await resp2.json().catch(() => ({}));
      if (!data2.error) {
        return { success: true, message_id: data2.message_id || "", fallback_text: true };
      }
      return { success: false, error: data2.error.message || data.error.message || "Erro DM" };
    }
  }

  if (data.error) return { success: false, error: data.error.message || "Erro ao enviar DM na Meta" };
  return { success: true, message_id: data.message_id || "" };
}

export async function executeCloudFlow(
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
        variants = String(ndata.text)
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
      }
      const chosen = variants.length
        ? renderVars(variants[Math.floor(Math.random() * variants.length)], ctx)
        : "";
      if (chosen && ctx.comment_id) {
        const res = await replyCommentMeta(acc, String(ctx.comment_id), chosen);
        if (!res.success) {
          hasErrors = true;
          firstError = firstError || res.error || "";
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
          firstError = firstError || res.error || "";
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
      const secs = Math.max(1, Math.min(15, Number(ndata.seconds || 2)));
      await new Promise((r) => setTimeout(r, secs * 1000));
      actions.push({
        node_id: nid,
        type: "delay",
        label: node.title || "Aguardar",
        preview: `Aguardou ${secs}s`,
        status: "ok",
      });
      queueIds.push(...findNextNodes(edges, nid, "out"));
    } else if (ntype === "condition") {
      const ruleType = String(ndata.rule_type || "keyword_contains");
      const ruleVal = String(ndata.value || "").trim().toLowerCase();
      const txtLower = String(ctx.text || "").toLowerCase();
      let passed = false;
      if (ruleType === "keyword_contains") {
        passed = !ruleVal || ruleVal.split(",").some((k) => txtLower.includes(k.trim()));
      } else if (ruleType === "always_true") {
        passed = true;
      }
      actions.push({
        node_id: nid,
        type: "condition",
        label: node.title || "Condição",
        preview: passed ? "Verdadeiro" : "Falso",
        status: "ok",
      });
      queueIds.push(...findNextNodes(edges, nid, passed ? "true" : "false"));
    } else {
      queueIds.push(...findNextNodes(edges, nid, "out"));
    }
  }

  return { status: hasErrors ? "partial_error" : "success", actions, error: firstError };
}

export async function resolveIgUsername(acc: AccountRow, igUserId: string): Promise<string> {
  if (!igUserId) return "amigo";
  try {
    const baseUrl = acc.is_direct_instagram
      ? `https://graph.instagram.com/${GRAPH_VERSION}`
      : `https://graph.facebook.com/${GRAPH_VERSION}`;
    const resp = await fetch(
      `${baseUrl}/${encodeURIComponent(igUserId)}?fields=username,name&access_token=${encodeURIComponent(
        acc.page_access_token
      )}`
    );
    const data = await resp.json().catch(() => ({}));
    return String(data.username || data.name || "amigo").replace(/^@/, "");
  } catch {
    return "amigo";
  }
}

/**
 * Checks if the same IG user already received this flow within its configured repeat window
 * (`once` = never re-send, `24h`, `7d`, or `always` = re-send on every distinct comment/DM).
 */
async function hasUserRecentExecution(
  supabase: ReturnType<typeof createAdminClient>,
  flow: FlowRow,
  eventType: string,
  igUserId: string,
  igUsername: string
): Promise<boolean> {
  if (eventType !== "comment" && eventType !== "dm") return false;
  const repeatMode = String(flow.repeat_mode || "once").trim().toLowerCase();
  if (repeatMode === "always") return false;

  const uid = String(igUserId || "").trim();
  const uname = String(igUsername || "").replace(/^@/, "").trim().toLowerCase();
  if (!uid && !uname) return false;

  let q = supabase
    .from("adm_manychat_executions")
    .select("id")
    .eq("local_flow_id", flow.local_flow_id)
    .in("event_type", ["comment", "dm"])
    .in("status", ["success", "processing", "partial_error"])
    .limit(1);

  if (uid) {
    q = q.eq("ig_user_id", uid);
  } else {
    q = q.ilike("ig_username", uname);
  }

  if (repeatMode === "24h" || repeatMode === "7d") {
    const hours = repeatMode === "7d" ? 24 * 7 : 24;
    q = q.gte("created_at", new Date(Date.now() - hours * 3_600_000).toISOString());
  }

  const { data } = await q;
  return Boolean(data && data.length > 0);
}

/**
 * Atomically claims `(local_flow_id, external_event_id)` before touching the Meta API
 * so concurrent webhook + poller runs can never double-reply to the same comment/DM.
 */
export async function claimAndExecuteFlow(
  supabase: ReturnType<typeof createAdminClient>,
  flow: FlowRow,
  acc: AccountRow,
  eventType: string,
  externalEventId: string,
  mediaId: string,
  igUserId: string,
  igUsername: string,
  inputText: string,
  ctx: Record<string, any>,
  startNodeId?: string
): Promise<{ claimed: boolean; status?: string; error?: string }> {
  if (!externalEventId) return { claimed: false };

  if (await hasUserRecentExecution(supabase, flow, eventType, igUserId, igUsername)) {
    return { claimed: false };
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("adm_manychat_executions")
    .insert({
      local_flow_id: flow.local_flow_id,
      meta_account_id: acc.meta_account_id,
      event_type: eventType,
      external_event_id: externalEventId,
      media_id: mediaId,
      ig_user_id: igUserId,
      ig_username: igUsername,
      input_text: inputText,
      status: "processing",
      actions_json: [],
      error_message: "",
    })
    .select("id")
    .single();

  if (insertErr) {
    if (insertErr.code === "23505" || String(insertErr.message || "").toLowerCase().includes("duplicate")) {
      return { claimed: false };
    }
    return { claimed: false, error: insertErr.message };
  }

  const res = await executeCloudFlow(supabase, flow, acc, ctx, startNodeId);

  await supabase
    .from("adm_manychat_executions")
    .update({
      status: res.status,
      actions_json: res.actions,
      error_message: res.error || "",
    })
    .eq("id", inserted.id);

  await supabase
    .from("adm_manychat_flows")
    .update({
      trigger_count: (flow.trigger_count || 0) + 1,
      last_triggered_at: new Date().toISOString(),
    })
    .eq("local_flow_id", flow.local_flow_id);

  flow.trigger_count = (flow.trigger_count || 0) + 1;
  return { claimed: true, status: res.status, error: res.error };
}

function parseMetaTimestampMs(raw: any): number {
  if (!raw) return 0;
  const normalized = String(raw).replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : 0;
}

export async function runCloudManychatPoll(
  supabase: ReturnType<typeof createAdminClient>,
  opts?: { cutoffMinutes?: number }
) {
  const cutoffMinutes = Math.max(1, Math.min(120, Number(opts?.cutoffMinutes ?? 15)));
  const cutoffMs = Date.now() - cutoffMinutes * 60_000;

  const [{ data: flowRows, error: flowErr }, { data: accRows, error: accErr }] = await Promise.all([
    supabase.from("adm_manychat_flows").select("*").eq("is_active", true),
    supabase.from("adm_manychat_accounts").select("*"),
  ]);

  if (flowErr || accErr) {
    return {
      checked_accounts: 0,
      checked_flows: 0,
      triggered: 0,
      errors: [flowErr?.message, accErr?.message].filter(Boolean) as string[],
    };
  }

  const activeFlows = (flowRows || []) as FlowRow[];
  const activeAccounts = (accRows || []) as AccountRow[];

  if (!activeFlows.length || !activeAccounts.length) {
    return { checked_accounts: 0, checked_flows: activeFlows.length, triggered: 0, errors: [] as string[] };
  }

  const accById = new Map<string, AccountRow>(
    activeAccounts
      .filter((a) => a.meta_account_id && a.page_access_token)
      .map((a) => [String(a.meta_account_id), a])
  );

  const flowsByAccount = new Map<string, FlowRow[]>();
  for (const flow of activeFlows) {
    const mid = String(flow.meta_account_id || "");
    if (!accById.has(mid)) continue;
    const arr = flowsByAccount.get(mid) || [];
    arr.push(flow);
    flowsByAccount.set(mid, arr);
  }

  let triggered = 0;
  const errors: string[] = [];
  const seenFlowUsers = new Set<string>();

  for (const [metaAccountId, accFlows] of flowsByAccount.entries()) {
    const acc = accById.get(metaAccountId)!;
    const ownUsername = String(acc.username || "").replace(/^@/, "").toLowerCase();
    const baseUrl = acc.is_direct_instagram
      ? `https://graph.instagram.com/${GRAPH_VERSION}`
      : `https://graph.facebook.com/${GRAPH_VERSION}`;

    const commentFlows = accFlows.filter((f) => ["comment_keyword", "comment_any"].includes(f.trigger_type));
    const dmFlows = accFlows.filter((f) => ["dm_keyword", "dm_any"].includes(f.trigger_type));

    // 1. Poll comments using ONE nested Graph API call per account
    if (commentFlows.length) {
      try {
        const mediaMap = new Map<string, any[]>();
        const fieldsWithReplies =
          "id,timestamp,comments.limit(20){id,text,username,from,timestamp,replies.limit(5){id,from}}";
        const fieldsPlain = "id,timestamp,comments.limit(20){id,text,username,from,timestamp}";

        const fetchMedia = async (fields: string) => {
          const url = `${baseUrl}/${encodeURIComponent(metaAccountId)}/media?fields=${encodeURIComponent(
            fields
          )}&limit=8&access_token=${encodeURIComponent(acc.page_access_token)}`;
          const resp = await fetch(url, { signal: AbortSignal.timeout(12000) });
          return resp.json().catch(() => ({}));
        };

        let mediaData = await fetchMedia(fieldsWithReplies);
        if (mediaData.error) {
          mediaData = await fetchMedia(fieldsPlain);
        }

        if (mediaData.error) {
          errors.push(`@${acc.username} /media: ${mediaData.error.message || "Erro Graph API"}`);
        } else {
          for (const p of mediaData.data || []) {
            const pid = String(p?.id || "");
            const cms: any[] = Array.isArray(p?.comments?.data) ? p.comments.data : [];
            if (pid) mediaMap.set(pid, cms);
          }

          // Any flow targeting a specific older post not included in the top 8
          const specificTargets = new Set(
            commentFlows
              .map((f) => String(f.target_media_id || "").trim())
              .filter((t) => t && t !== "ALL" && !mediaMap.has(t))
          );
          for (const targetId of specificTargets) {
            const cUrl = `${baseUrl}/${encodeURIComponent(
              targetId
            )}/comments?fields=id,text,username,from,timestamp,replies.limit(5){id,from}&limit=20&access_token=${encodeURIComponent(
              acc.page_access_token
            )}`;
            const cResp = await fetch(cUrl, { signal: AbortSignal.timeout(8000) });
            const cData = await cResp.json().catch(() => ({}));
            if (!cData.error) {
              mediaMap.set(targetId, Array.isArray(cData.data) ? cData.data : []);
            }
          }

          for (const [mid, rawComments] of mediaMap.entries()) {
            const ordered = rawComments.slice().reverse();
            for (const cm of ordered) {
              const cid = String(cm?.id || "");
              const text = String(cm?.text || "").trim();
              const fromId = String(cm?.from?.id || "");
              const fromUser = String(cm?.username || cm?.from?.username || "").replace(/^@/, "");
              if (!cid || !text) continue;
              if (fromId === metaAccountId || (ownUsername && fromUser.toLowerCase() === ownUsername)) continue;

              const cmMs = parseMetaTimestampMs(cm?.timestamp);
              if (!cmMs || cmMs < cutoffMs) continue;

              const repliesList: any[] = Array.isArray(cm?.replies?.data) ? cm.replies.data : [];
              const alreadyRepliedBySelf = repliesList.some((r) => {
                const rid = String(r?.from?.id || "");
                const ruser = String(r?.from?.username || "").replace(/^@/, "").toLowerCase();
                return rid === metaAccountId || (ownUsername && ruser === ownUsername);
              });
              if (alreadyRepliedBySelf) continue;

              for (const flow of commentFlows) {
                if (flow.target_media_id && flow.target_media_id !== "ALL" && flow.target_media_id !== mid) continue;
                const mode = flow.trigger_type === "comment_any" ? "any" : flow.match_mode || "contains";
                if (!matchesKeywords(text, flow.keywords || "", mode)) continue;

                const repeatMode = String(flow.repeat_mode || "once").toLowerCase();
                const userKey = `${flow.local_flow_id}:${fromId || fromUser.toLowerCase()}`;
                if (repeatMode !== "always" && userKey && seenFlowUsers.has(userKey)) continue;

                const ctx = {
                  event_type: "comment",
                  comment_id: cid,
                  media_id: mid,
                  ig_user_id: fromId,
                  username: fromUser || "amigo",
                  text,
                };
                const outcome = await claimAndExecuteFlow(
                  supabase,
                  flow,
                  acc,
                  "comment",
                  cid,
                  mid,
                  fromId,
                  fromUser,
                  text,
                  ctx
                );
                if (userKey && repeatMode !== "always") {
                  seenFlowUsers.add(userKey);
                }
                if (outcome.claimed) {
                  triggered++;
                  if (outcome.error) errors.push(`${flow.name}: ${outcome.error}`);
                }
              }
            }
          }
        }
      } catch (e: any) {
        errors.push(`@${acc.username} poll comments: ${String(e?.message || e)}`);
      }
    }

    // 2. Poll DMs only when DM flows or open postback sessions exist for this account
    const { data: openSessions } = await supabase
      .from("adm_manychat_sessions")
      .select("*")
      .eq("meta_account_id", metaAccountId)
      .gt("expires_at", new Date().toISOString())
      .limit(20);

    const hasOpenSessions = Array.isArray(openSessions) && openSessions.length > 0;
    if ((dmFlows.length > 0 || hasOpenSessions) && !acc.is_direct_instagram) {
      try {
        const convUrl = `${baseUrl}/${encodeURIComponent(
          metaAccountId
        )}/conversations?platform=instagram&fields=${encodeURIComponent(
          "id,messages.limit(4){id,message,from,created_time}"
        )}&limit=4&access_token=${encodeURIComponent(acc.page_access_token)}`;
        const convResp = await fetch(convUrl, { signal: AbortSignal.timeout(8000) });
        const convData = await convResp.json().catch(() => ({}));
        if (!convData.error && Array.isArray(convData.data)) {
          for (const conv of convData.data) {
            const msgs: any[] = Array.isArray(conv?.messages?.data) ? conv.messages.data : [];
            for (const msg of msgs.slice().reverse()) {
              const midMsg = String(msg?.id || "");
              const frmId = String(msg?.from?.id || "");
              const frmUser = String(msg?.from?.username || "").replace(/^@/, "");
              const msgText = String(msg?.message || "").trim();
              if (!midMsg || !frmId || frmId === metaAccountId) continue;
              if (ownUsername && frmUser.toLowerCase() === ownUsername) continue;

              const mMs = parseMetaTimestampMs(msg?.created_time);
              if (!mMs || mMs < cutoffMs) continue;

              const activeSess = (openSessions || []).find((s: any) => String(s.ig_user_id) === frmId);
              if (activeSess) {
                const branchFlow = accFlows.find((f) => f.local_flow_id === activeSess.local_flow_id);
                if (branchFlow) {
                  const curNode = (branchFlow.nodes_json || []).find(
                    (n) => String(n.id) === String(activeSess.current_node_id)
                  );
                  const btns: any[] = curNode?.data?.buttons || [];
                  const matchedBtn = msgText
                    ? btns.find(
                        (b) =>
                          b.type === "postback" &&
                          msgText.toLowerCase().includes(String(b.title || "").trim().toLowerCase())
                      )
                    : null;
                  if (matchedBtn && curNode) {
                    const targets = findNextNodes(branchFlow.edges_json || [], String(curNode.id), `btn:${matchedBtn.id}`);
                    if (targets.length) {
                      const uname = activeSess.ig_username || frmUser || (await resolveIgUsername(acc, frmId));
                      const ctx = {
                        event_type: "dm",
                        ig_user_id: frmId,
                        username: uname,
                        text: msgText,
                      };
                      const outcome = await claimAndExecuteFlow(
                        supabase,
                        branchFlow,
                        acc,
                        "dm_branch",
                        midMsg,
                        "",
                        frmId,
                        uname,
                        msgText,
                        ctx,
                        targets[0]
                      );
                      if (outcome.claimed) {
                        await supabase
                          .from("adm_manychat_sessions")
                          .delete()
                          .eq("meta_account_id", metaAccountId)
                          .eq("ig_user_id", frmId);
                        triggered++;
                      }
                      continue;
                    }
                  }
                }
              }

              if (!msgText) continue;
              for (const flow of dmFlows) {
                const mode = flow.trigger_type === "dm_any" ? "any" : flow.match_mode || "contains";
                if (!matchesKeywords(msgText, flow.keywords || "", mode)) continue;
                const uname = frmUser || (await resolveIgUsername(acc, frmId));
                const ctx = { event_type: "dm", ig_user_id: frmId, username: uname, text: msgText };
                const outcome = await claimAndExecuteFlow(
                  supabase,
                  flow,
                  acc,
                  "dm",
                  midMsg,
                  "",
                  frmId,
                  uname,
                  msgText,
                  ctx
                );
                if (outcome.claimed) triggered++;
              }
            }
          }
        }
      } catch {
        // Conversations endpoint can time out on large inboxes; don't fail comment polling
      }
    }
  }

  return {
    checked_accounts: flowsByAccount.size,
    checked_flows: activeFlows.length,
    triggered,
    errors,
  };
}
