// Balão: recebe foto/vídeo enviado do computador pelo editor e guarda
// no bucket próprio `balao-media` do Supabase Storage.
// Escrita só com a senha do admin (hash conferido no servidor); o
// arquivo já chega reduzido pelo navegador (foto comprimida, vídeo
// dentro do limite) e aqui o tamanho/tipo são conferidos de novo.
// O fluxo guarda só a URL — o JSON não incha. Mídia com desfoque
// continua protegida: a RPC pública troca a URL original pela
// derivada borrada, o lead nunca recebe o original.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKET = "balao-media";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
};

const TIPOS: Record<string, { ext: string; kind: string; max: number }> = {
  "image/jpeg": { ext: "jpg", kind: "image", max: 4 * 1024 * 1024 },
  "image/png": { ext: "png", kind: "image", max: 4 * 1024 * 1024 },
  "image/webp": { ext: "webp", kind: "image", max: 4 * 1024 * 1024 },
  "image/gif": { ext: "gif", kind: "image", max: 4 * 1024 * 1024 },
  "video/mp4": { ext: "mp4", kind: "video", max: 20 * 1024 * 1024 },
  "video/webm": { ext: "webm", kind: "video", max: 20 * 1024 * 1024 },
  "video/quicktime": { ext: "mov", kind: "video", max: 20 * 1024 * 1024 },
  "video/x-m4v": { ext: "m4v", kind: "video", max: 20 * 1024 * 1024 },
};

async function verifyAdmin(hash: unknown): Promise<boolean> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/verify_admin`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_hash: hash }),
  });
  return res.ok && (await res.json().catch(() => false)) === true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const form = await req.formData();
    if (!(await verifyAdmin(form.get("hash")))) {
      return Response.json({ error: "Senha inválida" }, { status: 401, headers: cors });
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      return Response.json({ error: "Nenhum arquivo enviado" }, { status: 400, headers: cors });
    }
    const tipo = TIPOS[file.type];
    if (!tipo) {
      return Response.json(
        { error: "Tipo não aceito. Envie foto JPG, PNG, WebP ou GIF, ou vídeo MP4, WebM ou MOV." },
        { status: 400, headers: cors },
      );
    }
    if (file.size === 0 || file.size > tipo.max) {
      const limite = tipo.kind === "video" ? "20 MB" : "4 MB";
      return Response.json(
        { error: `Arquivo grande demais depois da redução (limite ${limite}). Reduza e tente de novo.` },
        { status: 400, headers: cors },
      );
    }
    const agora = new Date();
    const pasta = `${agora.getUTCFullYear()}/${String(agora.getUTCMonth() + 1).padStart(2, "0")}`;
    const path = `${pasta}/${crypto.randomUUID()}.${tipo.ext}`;
    const up = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": file.type,
        "x-upsert": "false",
        "cache-control": "31536000",
      },
      body: file,
    });
    if (!up.ok) {
      const detalhe = await up.text().catch(() => "");
      console.error("upload balao-media falhou", up.status, detalhe.slice(0, 300));
      return Response.json(
        { error: "Não consegui guardar o arquivo. Tente de novo." },
        { status: 502, headers: cors },
      );
    }
    return Response.json({
      url: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`,
      path, kind: tipo.kind, size: file.size, type: file.type,
    }, { headers: cors });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Não foi possível enviar o arquivo" },
      { status: 400, headers: cors },
    );
  }
});
