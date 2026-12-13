import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const versionData = {
    version: "2.7.0",
    release_date: "2026-12-13",
    app_name: "Central DGS",
    release_notes: [
      "Estúdios DGS - Páginas & Marca: Cadastre suas páginas, @, logotipo, paleta, fontes e voz para manter consistência visual e de texto.",
      "Frases Studio: Crie cards 4:5 (pretos, brancos ou com foto), gere em lote, extraia frases de prints via IA, converta em Reels 9:16 e agende.",
      "Reels Studio (em ajustes finais): Editor vertical 9:16 com modelos, legenda gancho no topo e integração direta com biblioteca e Radar.",
      "Carrossel Studio (em ajustes finais): Geração estruturada de carrosséis em lote/único e edição de slides com suporte a Gemini IA.",
      "Pastas & Bot do Telegram 24h: Organize projetos em pastas e envie cards, carrosséis e vídeos direto para o seu Telegram em segundos."
    ],
    download_url: "https://digitalsupply.pro/downloads/Launcher_Central_DGS.exe",
    launcher_url: "https://digitalsupply.pro/downloads/Launcher_Central_DGS.exe",
    core_url: "https://digitalsupply.pro/downloads/Central_DGS_Core.zip",
    patch_url: "https://digitalsupply.pro/downloads/Central_DGS_Patch.zip",
    min_compatible_version: "2.0.0"
  };

  return NextResponse.json(versionData, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    },
  });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}
