import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MetaConnectClient } from "./MetaConnectClient";

export const metadata: Metadata = {
  title: "Meta & Instagram Integration | Central DGS Automacao",
  description: "Connect your Instagram Business account via Meta OAuth to publish content, view insights, and manage comments and Direct Messages.",
};

export default async function MetaConnectPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <div className="min-h-screen bg-[#070906] text-neutral-100 py-8 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto">
        <Suspense fallback={<div className="text-xs text-neutral-400">Loading integration hub...</div>}>
          <MetaConnectClient />
        </Suspense>
      </div>
    </div>
  );
}
