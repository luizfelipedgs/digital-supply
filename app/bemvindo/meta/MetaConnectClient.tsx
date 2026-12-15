"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";

type SocialAccount = {
  id: string;
  platform: string;
  account_name: string | null;
  username: string | null;
  avatar_url: string | null;
  meta_account_id: string | null;
  meta_page_id: string | null;
  status: string;
  updated_at: string;
};

type MediaItem = {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
};

type CommentItem = {
  id: string;
  text?: string;
  username?: string;
  timestamp?: string;
  replies?: { data?: Array<{ id: string; text?: string; username?: string }> };
};

const META_APP_ID = "1389943706440877";
const META_REDIRECT_URI = "https://digitalsupply.pro/api/meta/oauth/callback";
const META_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_insights",
  "instagram_manage_comments",
  "instagram_manage_messages",
].join(",");

export function MetaConnectClient() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [profileData, setProfileData] = useState<any>(null);
  const [pageData, setPageData] = useState<any>(null);
  const [insightsData, setInsightsData] = useState<any>(null);
  const [mediaList, setMediaList] = useState<MediaItem[]>([]);
  const [selectedMediaId, setSelectedMediaId] = useState<string>("");
  const [comments, setComments] = useState<CommentItem[]>([]);

  const [pubMediaType, setPubMediaType] = useState<"IMAGE" | "REELS">("IMAGE");
  const [pubMediaUrl, setPubMediaUrl] = useState("");
  const [pubCaption, setPubCaption] = useState("");

  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [dmText, setDmText] = useState<Record<string, string>>({});

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/meta/web?action=accounts");
      const data = await res.json();
      if (res.ok && Array.isArray(data.accounts)) {
        setAccounts(data.accounts);
        setSelectedId((prev) => prev || data.accounts[0]?.id || "");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAccountDetails = useCallback(async (accId: string) => {
    if (!accId) return;
    setBusyMsg("Loading Instagram profile, insights and media...");
    try {
      const [piRes, mRes] = await Promise.all([
        fetch(`/api/meta/web?action=profile_and_insights&account_id=${encodeURIComponent(accId)}`).then((r) => r.json()),
        fetch(`/api/meta/web?action=media&account_id=${encodeURIComponent(accId)}`).then((r) => r.json()),
      ]);
      setProfileData(piRes.profile || null);
      setPageData(piRes.page || null);
      setInsightsData(piRes.insights || null);
      const items: MediaItem[] = Array.isArray(mRes.media?.data) ? mRes.media.data : [];
      setMediaList(items);
      if (items[0]?.id) {
        setSelectedMediaId(items[0].id);
      } else {
        setSelectedMediaId("");
        setComments([]);
      }
    } catch (e: any) {
      setStatusMsg({ type: "err", text: e?.message || "Erro ao carregar detalhes da conta" });
    } finally {
      setBusyMsg(null);
    }
  }, []);

  const loadComments = useCallback(async (accId: string, mediaId: string) => {
    if (!accId || !mediaId) return;
    const res = await fetch(
      `/api/meta/web?action=comments&account_id=${encodeURIComponent(accId)}&media_id=${encodeURIComponent(mediaId)}`
    ).then((r) => r.json());
    setComments(Array.isArray(res.comments?.data) ? res.comments.data : []);
  }, []);

  useEffect(() => {
    const code = searchParams.get("code");
    const errDesc = searchParams.get("error_description") || searchParams.get("error");
    if (errDesc) {
      setStatusMsg({ type: "err", text: `Meta OAuth: ${errDesc}` });
      router.replace("/bemvindo/meta");
      loadAccounts();
      return;
    }
    if (code) {
      setBusyMsg("Completing Meta OAuth authorization...");
      fetch("/api/meta/web", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "oauth_exchange", code }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.ok) {
            const count = Array.isArray(data.connected_accounts) ? data.connected_accounts.length : 0;
            setStatusMsg({
              type: "ok",
              text:
                count > 0
                  ? `Connected ${count} Instagram Business account(s) via Meta OAuth.`
                  : "Facebook OAuth succeeded, no Instagram Business account linked to selected pages.",
            });
          } else {
            setStatusMsg({ type: "err", text: data.error || "Failed to connect Meta account" });
          }
        })
        .finally(() => {
          setBusyMsg(null);
          router.replace("/bemvindo/meta");
          loadAccounts();
        });
      return;
    }
    loadAccounts();
  }, [searchParams, router, loadAccounts]);

  useEffect(() => {
    if (selectedId) loadAccountDetails(selectedId);
  }, [selectedId, loadAccountDetails]);

  useEffect(() => {
    if (selectedId && selectedMediaId) loadComments(selectedId, selectedMediaId);
  }, [selectedId, selectedMediaId, loadComments]);

  function startMetaOAuth() {
    const state = `dgs_web_${Math.random().toString(36).slice(2, 10)}`;
    const params = new URLSearchParams({
      client_id: META_APP_ID,
      redirect_uri: META_REDIRECT_URI,
      response_type: "code",
      scope: META_SCOPES,
      auth_type: "rerequest",
      state,
    });
    window.location.href = `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
  }

  async function handleDisconnect(accId: string) {
    setBusyMsg("Disconnecting account...");
    try {
      const res = await fetch("/api/meta/web", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect", account_id: accId }),
      }).then((r) => r.json());
      if (res.ok) {
        setStatusMsg({ type: "ok", text: "Account disconnected and stored token removed." });
        if (selectedId === accId) {
          setSelectedId("");
          setProfileData(null);
          setMediaList([]);
          setComments([]);
        }
        await loadAccounts();
      }
    } finally {
      setBusyMsg(null);
    }
  }

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setBusyMsg("Publishing via Instagram Graph API...");
    setStatusMsg(null);
    try {
      const res = await fetch("/api/meta/web", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish_media",
          account_id: selectedId,
          media_type: pubMediaType,
          media_url: pubMediaUrl,
          caption: pubCaption,
        }),
      }).then((r) => r.json());
      if (res.ok) {
        setStatusMsg({ type: "ok", text: `Published successfully! Media ID: ${res.id}` });
        setPubMediaUrl("");
        setPubCaption("");
        await loadAccountDetails(selectedId);
      } else {
        setStatusMsg({ type: "err", text: res.error || "Publish failed" });
      }
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleReplyComment(commentId: string) {
    const msg = (replyText[commentId] || "").trim();
    if (!selectedId || !msg) return;
    setBusyMsg("Posting public comment reply...");
    try {
      const res = await fetch("/api/meta/web", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply_comment", account_id: selectedId, comment_id: commentId, message: msg }),
      }).then((r) => r.json());
      if (res.ok) {
        setStatusMsg({ type: "ok", text: "Comment reply posted via instagram_manage_comments." });
        setReplyText((prev) => ({ ...prev, [commentId]: "" }));
        await loadComments(selectedId, selectedMediaId);
      } else {
        setStatusMsg({ type: "err", text: res.error || "Failed to reply comment" });
      }
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleSendDm(commentId: string) {
    const msg = (dmText[commentId] || "").trim();
    if (!selectedId || !msg) return;
    setBusyMsg("Sending Direct Message via Meta Messaging API...");
    try {
      const res = await fetch("/api/meta/web", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send_dm", account_id: selectedId, comment_id: commentId, message: msg }),
      }).then((r) => r.json());
      if (res.ok) {
        setStatusMsg({ type: "ok", text: "Direct Message sent via instagram_manage_messages." });
        setDmText((prev) => ({ ...prev, [commentId]: "" }));
      } else {
        setStatusMsg({ type: "err", text: res.error || "Failed to send DM" });
      }
    } finally {
      setBusyMsg(null);
    }
  }

  const insightRows: Array<{ name: string; total?: number }> = Array.isArray(insightsData?.data)
    ? insightsData.data.map((m: any) => ({
        name: m.title || m.name,
        total: m.total_value?.value ?? m.values?.[0]?.value ?? 0,
      }))
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <Link href="/bemvindo" className="text-xs text-brand hover:underline no-underline">
            &larr; Voltar / Back to Dashboard
          </Link>
          <h1 className="text-2xl font-bold text-neutral-100 mt-2">
            Central DGS Automacao — Meta &amp; Instagram Integration
          </h1>
          <p className="text-xs text-neutral-400 mt-1">
            Official Meta Graph API integration for Instagram Business publishing, Insights, Comment Replies, and Direct Messaging.
          </p>
        </div>
        <button
          onClick={startMetaOAuth}
          className="dgs-btn-primary w-auto px-5 py-3 text-sm font-semibold rounded-xl cursor-pointer shrink-0"
        >
          Connect with Facebook / Instagram
        </button>
      </div>

      {busyMsg && (
        <div className="rounded-xl border border-brand/30 bg-brand/10 px-4 py-3 text-xs text-brand">
          {busyMsg}
        </div>
      )}

      {statusMsg && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            statusMsg.type === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-red-500/30 bg-red-500/10 text-red-300"
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Connected Accounts (pages_show_list + instagram_basic) */}
      <section className="rounded-2xl border border-white/10 bg-[#0d100c]/90 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-neutral-100">
            Connected Pages &amp; Instagram Accounts (pages_show_list / instagram_basic)
          </h2>
          <span className="text-xs text-neutral-500">{accounts.length} connected</span>
        </div>

        {loading ? (
          <p className="text-xs text-neutral-500">Loading connected accounts...</p>
        ) : accounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 p-6 text-center space-y-3">
            <p className="text-sm text-neutral-300">No Instagram Business account connected yet.</p>
            <p className="text-xs text-neutral-500">
              Click &quot;Connect with Facebook / Instagram&quot; above to authorize Pages, Insights, Publishing, Comments, and Direct Messaging via Meta OAuth.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {accounts.map((acc) => {
              const active = acc.id === selectedId;
              return (
                <div
                  key={acc.id}
                  onClick={() => setSelectedId(acc.id)}
                  className={`rounded-xl border p-4 cursor-pointer transition-colors flex items-center justify-between gap-3 ${
                    active ? "border-brand bg-brand/5" : "border-white/10 bg-white/[0.02] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {acc.avatar_url ? (
                      <img src={acc.avatar_url} alt={acc.username || ""} className="w-10 h-10 rounded-full object-cover shrink-0" />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-xs shrink-0">IG</div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-neutral-100 truncate">
                        {acc.username || acc.account_name}
                      </div>
                      <div className="text-[11px] text-neutral-400 truncate">
                        IG ID: {acc.meta_account_id} · Page ID: {acc.meta_page_id}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDisconnect(acc.id);
                    }}
                    className="text-[11px] text-red-400 hover:text-red-300 px-2.5 py-1 rounded border border-red-500/20 bg-red-500/5 shrink-0 cursor-pointer"
                  >
                    Disconnect
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {selectedId && (
        <>
          {/* Profile & Insights */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-white/10 bg-[#0d100c]/90 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-neutral-100">
                Instagram Profile &amp; Facebook Page Info
              </h2>
              {profileData && !profileData.error ? (
                <div className="space-y-1.5 text-xs text-neutral-300">
                  <div><strong>Username:</strong> @{profileData.username}</div>
                  <div><strong>Name:</strong> {profileData.name}</div>
                  <div><strong>Followers:</strong> {profileData.followers_count ?? 0} · <strong>Media:</strong> {profileData.media_count ?? 0}</div>
                  {pageData && !pageData.error && (
                    <div><strong>Facebook Page:</strong> {pageData.name} (ID: {pageData.id})</div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-neutral-500">
                  {profileData?.error?.message || "Select an account to view profile info."}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#0d100c]/90 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-neutral-100">
                Insights (instagram_manage_insights)
              </h2>
              {insightRows.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  {insightRows.map((row) => (
                    <div key={row.name} className="rounded-lg bg-white/[0.03] border border-white/5 p-3">
                      <div className="text-[11px] text-neutral-400 truncate">{row.name}</div>
                      <div className="text-lg font-bold text-brand mt-1">{row.total ?? 0}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-500">
                  {insightsData?.error?.message || "No insights returned yet for this period."}
                </p>
              )}
            </div>
          </section>

          {/* Content Publish */}
          <section className="rounded-2xl border border-white/10 bg-[#0d100c]/90 p-5 space-y-4">
            <h2 className="text-base font-semibold text-neutral-100">
              Publish Content to Instagram (instagram_content_publish)
            </h2>
            <form onSubmit={handlePublish} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-[11px] text-neutral-400 mb-1">Media Type</label>
                <select
                  value={pubMediaType}
                  onChange={(e) => setPubMediaType(e.target.value as "IMAGE" | "REELS")}
                  className="dgs-input text-xs"
                >
                  <option value="IMAGE">Image (JPG/PNG)</option>
                  <option value="REELS">Reel (MP4)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-neutral-400 mb-1">Public HTTPS Media URL</label>
                <input
                  type="url"
                  required
                  placeholder="https://digitalsupply.pro/kit3d/vsl-capa.jpg"
                  value={pubMediaUrl}
                  onChange={(e) => setPubMediaUrl(e.target.value)}
                  className="dgs-input text-xs"
                />
              </div>
              <div>
                <button type="submit" className="dgs-btn-primary w-full py-2.5 text-xs font-semibold rounded-lg cursor-pointer">
                  Publish Now
                </button>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] text-neutral-400 mb-1">Caption</label>
                <input
                  type="text"
                  placeholder="Caption for your Instagram post..."
                  value={pubCaption}
                  onChange={(e) => setPubCaption(e.target.value)}
                  className="dgs-input text-xs"
                />
              </div>
            </form>
          </section>

          {/* Posts, Comments & Direct Messaging */}
          <section className="rounded-2xl border border-white/10 bg-[#0d100c]/90 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-neutral-100">
                Comments &amp; Direct Automation (pages_read_engagement / instagram_manage_comments / instagram_manage_messages)
              </h2>
              {mediaList.length > 0 && (
                <select
                  value={selectedMediaId}
                  onChange={(e) => setSelectedMediaId(e.target.value)}
                  className="dgs-input w-full sm:w-64 text-xs"
                >
                  {mediaList.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.media_type} — {(m.caption || m.id).slice(0, 36)} ({m.comments_count ?? 0} comments)
                    </option>
                  ))}
                </select>
              )}
            </div>

            {comments.length === 0 ? (
              <p className="text-xs text-neutral-500">No comments found on the selected post.</p>
            ) : (
              <div className="space-y-3">
                {comments.map((c) => (
                  <div key={c.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-brand">@{c.username || "user"}</span>
                      <span className="text-[11px] text-neutral-500">ID: {c.id}</span>
                    </div>
                    <p className="text-xs text-neutral-200">{c.text}</p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Public comment reply..."
                          value={replyText[c.id] || ""}
                          onChange={(e) => setReplyText((prev) => ({ ...prev, [c.id]: e.target.value }))}
                          className="dgs-input text-xs flex-1"
                        />
                        <button
                          type="button"
                          onClick={() => handleReplyComment(c.id)}
                          className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-neutral-100 shrink-0 cursor-pointer"
                        >
                          Reply
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Private Direct Message (DM)..."
                          value={dmText[c.id] || ""}
                          onChange={(e) => setDmText((prev) => ({ ...prev, [c.id]: e.target.value }))}
                          className="dgs-input text-xs flex-1"
                        />
                        <button
                          type="button"
                          onClick={() => handleSendDm(c.id)}
                          className="px-3 py-2 rounded-lg bg-brand/20 hover:bg-brand/30 text-xs text-brand border border-brand/30 shrink-0 cursor-pointer"
                        >
                          Send DM
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
