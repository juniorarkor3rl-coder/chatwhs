// Balão: webhook da CloudPag para pedidos BAL- (balao_orders). Valida
// HMAC-SHA256 sobre o corpo bruto, consulta a transação na API e só então
// libera. Registrar esta URL como webhook adicional no painel da CloudPag;
// enquanto isso, a confirmação também acontece por consulta no servidor
// (balao-criar-cobranca com check=true).
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLOUDPAG_KEY = Deno.env.get("CLOUDPAG_SECRET_KEY") ?? "";
const WEBHOOK_SECRET = Deno.env.get("CLOUDPAG_WEBHOOK_SECRET") ?? "";

async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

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

Deno.serve(async (req) => {
  if (!WEBHOOK_SECRET || !CLOUDPAG_KEY) {
    return Response.json({ error: "CloudPag não configurada no servidor" }, { status: 500 });
  }
  const raw = await req.text();
  const signature = req.headers.get("X-CloudPag-Signature") ?? "";
  const expected = await hmacHex(WEBHOOK_SECRET, raw);
  if (!safeEqual(signature, expected)) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }
  // deno-lint-ignore no-explicit-any
  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const deliveryId = req.headers.get("X-CloudPag-Delivery") ?? event.id ?? null;
  if (event.event === "webhook.test") {
    if (deliveryId) await rpc("record_cloudpag_event", { p_id: String(deliveryId), p_event: event.event, p_code: null });
    return Response.json({ received: true, test: true });
  }
  const txId = event.data?.id;
  if (!txId) return Response.json({ received: true });
  // Confirma na API antes de liberar qualquer pedido.
  const res = await fetch(`https://cloudpag.online/api/transactions/${txId}`, {
    headers: { "X-API-Key": CLOUDPAG_KEY, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) {
    // Falha transitória de consulta: 502 para a CloudPag reenviar.
    return Response.json({ error: "Consulta à CloudPag falhou" }, { status: 502 });
  }
  const data = await res.json().catch(() => null);
  const tx = data?.transaction;
  const code = tx?.external_id;
  if (!tx || typeof code !== "string") return Response.json({ received: true });
  if (!code.startsWith("BAL-")) return Response.json({ received: true });
  const order = await rpc("balao_get_order_internal", { p_code: code });
  if (order) {
    const cents = Math.round(parseFloat(String(tx.amount ?? "0")) * 100);
    const matches = tx.currency === "BRL" && tx.payment_method === "pix" &&
      cents === order.total_cents &&
      (!order.cloudpag_transaction_id || order.cloudpag_transaction_id === tx.id);
    if (matches) {
      await rpc("balao_set_cloudpag_transaction", {
        p_code: code, p_tx_id: tx.id,
        p_status: tx.status ?? null, p_expiration: tx.pix?.expiration ?? null,
      });
      if (tx.status === "paid" && order.status === "aguardando_pagamento") {
        await rpc("balao_mark_order_paid", { p_code: code });
      } else if (tx.status === "refunded" || tx.status === "chargeback") {
        await rpc("balao_mark_order_refunded", {
          p_code: code,
          p_kind: tx.status === "refunded" ? "estornado" : "chargeback",
        });
      }
    }
  }
  // Persiste/deduplica a entrega antes de responder 200.
  if (deliveryId) {
    await rpc("record_cloudpag_event", { p_id: String(deliveryId), p_event: event.event ?? null, p_code: code });
  }
  return Response.json({ received: true });
});
