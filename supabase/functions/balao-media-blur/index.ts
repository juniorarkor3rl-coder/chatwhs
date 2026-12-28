// Balão: gera a derivada borrada de uma imagem NO SERVIDOR.
// O editor pede a derivada ao salvar; o lead só recebe a derivada
// (a RPC balao_get_public_flow troca a URL original por ela).
// Original nunca é entregue ao visitante. Exige senha do admin (hash).
// Dois jeitos de entrada:
//  - { url }: servidor busca a imagem (JPEG/PNG/GIF/BMP).
//  - { imageDataUrl }: o editor manda um quadro JPEG já convertido —
//    é o caminho da foto enviada do computador (WebP, que esta função
//    não decodifica pela URL) e da capa do vídeo protegido. Quem
//    borra continua sendo o servidor; o original é do dono, no editor.
import { Image } from "https://deno.land/x/imagescript@1.2.15/mod.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
};

async function rpc(fn: string, args: Record<string, unknown>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  return res.ok ? await res.json().catch(() => null) : null;
}

function ipPrivado(ip: string): boolean {
  if (ip.includes(":")) return ip === "::1" || ip.toLowerCase().startsWith("fe80") || ip.toLowerCase().startsWith("fc") || ip.toLowerCase().startsWith("fd");
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some(Number.isNaN)) return true;
  return p[0] === 10 || p[0] === 127 || p[0] === 0 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 169 && p[1] === 254) || p[0] >= 224;
}

// Busca com trava anti-SSRF: só HTTPS público, sem IP privado/localhost,
// redirects revalidados, limite de tamanho e de tipo (imagem).
async function buscarImagem(rawUrl: string): Promise<Uint8Array> {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= 3; hop++) {
    if (url.protocol !== "https:") throw new Error("Só links https são aceitos");
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || ipPrivado(host)) {
      throw new Error("Endereço não permitido");
    }
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(host) && !host.includes(":")) {
      const ips = await Deno.resolveDns(host, "A").catch(() => [] as string[]);
      if (ips.length && ips.some(ipPrivado)) throw new Error("Endereço não permitido");
    }
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: { Accept: "image/*" },
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("Redirect sem destino");
      url = new URL(loc, url);
      continue;
    }
    if (!res.ok) throw new Error(`A imagem respondeu ${res.status}`);
    const tipo = res.headers.get("content-type") ?? "";
    if (!tipo.startsWith("image/")) throw new Error("O link não é uma imagem");
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) throw new Error("Imagem maior que 8 MB");
    return buf;
  }
  throw new Error("Redirects demais");
}

function bytesDoDataUrl(dataUrl: string): Uint8Array {
  const m = /^data:image\/(jpeg|png|gif|bmp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) throw new Error("Quadro inválido: envie JPEG ou PNG");
  const bin = atob(m[2]);
  if (bin.length > 6 * 1024 * 1024) throw new Error("Quadro maior que 6 MB");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { hash, url, imageDataUrl, blur } = await req.json();
    if (!(await rpc("verify_admin", { p_hash: hash }))) {
      return Response.json({ error: "Senha inválida" }, { status: 401, headers: cors });
    }
    const raio = Math.min(40, Math.max(4, Number(blur) || 12));
    const bytes = imageDataUrl
      ? bytesDoDataUrl(String(imageDataUrl))
      : await buscarImagem(String(url ?? ""));
    const img = await Image.decode(bytes);
    /* derivada pequena e raio limitado: desfoque grande em imagem
       grande estourava o tempo da função e a derivada não nascia */
    const escala = Math.min(1, 360 / img.width);
    if (escala < 1) img.resize(Math.max(24, Math.round(img.width * escala)), Image.RESIZE_AUTO);
    img.gaussianBlur(Math.max(2, Math.min(14, Math.round(raio * escala * 2))));
    const jpeg = await img.encodeJPEG(72);
    let bin = "";
    for (let i = 0; i < jpeg.length; i += 8192) {
      bin += String.fromCharCode(...jpeg.subarray(i, i + 8192));
    }
    return Response.json({ dataUrl: `data:image/jpeg;base64,${btoa(bin)}` }, { headers: cors });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Não foi possível gerar a versão borrada" },
      { status: 400, headers: cors },
    );
  }
});
