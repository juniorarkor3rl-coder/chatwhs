// Balão: cria a cobrança Pix do pedido (balao_orders) no gateway ativo das
// lojas (CloudPag principal, failover existente). Total já recalculado no
// servidor pela RPC balao_create_order; aqui só gera/confirma a cobrança.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CASHINPAY_KEY = Deno.env.get("CASHINPAY_API_KEY") ?? "";
const MASTERFY_KEY = Deno.env.get("MASTERFY_API_KEY") ?? "";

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

// Pagador fixo/gerado no servidor (28/12): o lead não informa nome,
// e-mail, CPF nem telefone. A RPC balao_create_order grava os dados
// (fixos do editor ou genéricos gerados); aqui só completamos pedidos
// antigos sem algum campo, com o mesmo padrão genérico transparente.
// deno-lint-ignore no-explicit-any
function payer(order: any) {
  const c = order.customer ?? {};
  const doc = String(c.cpf ?? "").replace(/\D/g, "");
  const tel = String(c.telefone ?? "").replace(/\D/g, "");
  return {
    nome: String(c.nome ?? "").trim().length >= 3 ? c.nome : "Cliente Balao",
    email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email ?? "")
      ? c.email : `pedido.${String(order.code).toLowerCase()}@example.com`,
    cpf: doc,
    telefone: [10, 11].includes(tel.length) ? tel : "11999999999",
  };
}

type PixResult = { pix: { qrcode: string; copy_paste: string; expiration?: string }; gateway: string } | { uncertain: true } | null;

// deno-lint-ignore no-explicit-any
async function cashinpay(order: any): Promise<PixResult> {
  if (!CASHINPAY_KEY) return null;
  const c = payer(order);
  const headers = {
    Authorization: `Bearer ${CASHINPAY_KEY}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "Balao/1.0",
  };
  // Se já existe cobrança deste pedido, reaproveita (evita Pix duplicado).
  const buscarExistente = async (): Promise<PixResult> => {
    const existing = await fetch(
      `https://api.cashinpaybr.com/api/v1/transactions/${order.code}`,
      { headers, signal: AbortSignal.timeout(8000) },
    ).catch(() => null);
    if (existing?.ok) {
      const found = await existing.json().catch(() => null);
      if (found?.data?.pix?.copy_paste && found.data.status === "pending") {
        return { pix: found.data.pix, gateway: "cashinpay" };
      }
      if (found?.data?.status === "paid") return { pix: found.data.pix, gateway: "cashinpay" };
    }
    return null;
  };
  // Pedido que já gerou Pix aqui: reaproveita direto. Pedido novo cria
  // direto, sem gastar uma consulta prévia que voltaria vazia; se a
  // criação falhar (ex.: cobrança já existia), aí sim consulta.
  if (order.gateway === "cashinpay") {
    const reaproveitado = await buscarExistente();
    if (reaproveitado) return reaproveitado;
  }
  const res = await fetch("https://api.cashinpaybr.com/api/v1/transactions", {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers,
    body: JSON.stringify({
      amount: order.total_cents / 100,
      transaction_id: order.code,
      description: `Pedido ${order.code} - ${order.product}`,
      customer: {
        name: c.nome,
        email: c.email,
        phone: String(c.telefone ?? "").replace(/\D/g, ""),
        document: String(c.cpf ?? "").replace(/\D/g, "") || undefined,
      },
    }),
  }).catch(() => null);
  if (!res?.ok) return await buscarExistente();
  const data = await res.json().catch(() => null);
  if (data?.data?.pix?.copy_paste) return { pix: data.data.pix, gateway: "cashinpay" };
  return await buscarExistente();
}

// deno-lint-ignore no-explicit-any
async function masterfy(order: any): Promise<PixResult> {
  if (!MASTERFY_KEY) return null;
  const c = payer(order);
  const res = await fetch("https://api.masterfypagamentos.com/v1/payment", {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: `Bearer ${MASTERFY_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": "Balao/1.0",
    },
    body: JSON.stringify({
      amount: order.total_cents,
      currency: "BRL",
      method: "PIX",
      description: `Pedido ${order.code} - ${order.product}`,
      externalRef: order.code,
      notificationUrl: `${SUPABASE_URL}/functions/v1/balao-criar-cobranca`,
      payer: {
        name: c.nome,
        taxId: String(c.cpf ?? "").replace(/\D/g, ""),
        email: c.email,
        phone: `+55${String(c.telefone ?? "").replace(/\D/g, "")}`,
      },
      items: [{
        quantity: 1,
        name: order.product,
        price: order.total_cents,
        type: "DIGITAL",
      }],
    }),
  }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  const copyPaste = data?.data?.copypaste ?? data?.data?.copyPaste;
  return copyPaste
    ? { pix: { qrcode: copyPaste, copy_paste: copyPaste }, gateway: "masterfy" }
    : null;
}

// --- CloudPag (reserva real; MasterFy retornou "Provider error" em 2026-12-20) ---
const CLOUDPAG_KEY = Deno.env.get("CLOUDPAG_SECRET_KEY") ?? "";

function amountCents(v: unknown): number {
  return Math.round(parseFloat(String(v ?? "0")) * 100);
}

// deno-lint-ignore no-explicit-any
async function cloudpagQuery(txId: string): Promise<any | null> {
  const res = await fetch(`https://cloudpag.online/api/transactions/${txId}`, {
    headers: { "X-API-Key": CLOUDPAG_KEY, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.transaction ?? null;
}

// Confere vínculo/valor/moeda e aplica o status confirmado no pedido.
// deno-lint-ignore no-explicit-any
async function cloudpagApply(order: any, tx: any): Promise<boolean> {
  if (!tx || tx.external_id !== order.code) return false;
  if (tx.currency !== "BRL" || amountCents(tx.amount) !== order.total_cents) return false;
  await rpc("balao_set_cloudpag_transaction", {
    p_code: order.code, p_tx_id: tx.id ?? null,
    p_status: tx.status ?? null, p_expiration: tx.pix?.expiration ?? null,
  });
  if (tx.status === "paid" && order.status === "aguardando_pagamento") {
    await rpc("balao_mark_order_paid", { p_code: order.code });
  } else if (tx.status === "refunded" || tx.status === "chargeback") {
    await rpc("balao_mark_order_refunded", {
      p_code: order.code,
      p_kind: tx.status === "refunded" ? "estornado" : "chargeback",
    });
  }
  return true;
}

type CloudPagResult =
  | { pix: { qrcode: string; copy_paste: string; expiration?: string }; gateway: string }
  | { uncertain: true }
  | null;

// deno-lint-ignore no-explicit-any
async function cloudpag(order: any, description: string): Promise<CloudPagResult> {
  if (!CLOUDPAG_KEY) return null; // sem secret: falha clara, failover segue
  // Tentativa já existente: consulta a mesma, nunca cria outra.
  if (order.cloudpag_transaction_id) {
    const tx = await cloudpagQuery(order.cloudpag_transaction_id);
    if (!tx) return { uncertain: true };
    if (!(await cloudpagApply(order, tx))) return { uncertain: true };
    const copy = tx.pix?.copy_paste ?? tx.pix?.qr_code;
    if ((tx.status === "pending" || tx.status === "paid") && copy) {
      return { pix: { qrcode: copy, copy_paste: copy, expiration: tx.pix?.expiration }, gateway: "cloudpag" };
    }
    if (["failed", "cancelled", "expired"].includes(tx.status)) return null;
    return { uncertain: true };
  }
  const c = payer(order);
  const body = order.cloudpag_request_body ?? {
    amount: order.total_cents / 100,
    currency: "BRL",
    payment_method: "pix",
    description,
    external_id: order.code,
    source_url: `https://balao.acessobr.store/f/${order.flow_slug}`,
    metadata: { offer: order.product, offer_name: order.product },
    customer: {
      name: c.nome,
      email: c.email,
      document: String(c.cpf ?? "").replace(/\D/g, ""),
      phone: String(c.telefone ?? "").replace(/\D/g, ""),
    },
  };
  const key = order.cloudpag_idempotency_key ?? `pedido-${order.code}`;
  const saved = await rpc("balao_save_cloudpag_attempt", {
    p_code: order.code, p_key: key, p_body: body,
  });
  const finalBody = saved?.cloudpag_request_body ?? body;
  const finalKey = saved?.cloudpag_idempotency_key ?? key;
  const post = () =>
    fetch("https://app.cloudpag.online/api/transactions", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      headers: {
        "X-API-Key": CLOUDPAG_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": finalKey,
      },
      body: JSON.stringify(finalBody),
    }).catch(() => null);
  let res = await post();
  if (!res) res = await post(); // timeout sem ID: mesma chave, mesmo corpo
  if (!res) return { uncertain: true };
  const data = await res.json().catch(() => null);
  const tx = data?.transaction;
  if (!tx?.id) {
    // Erro definitivo (401/403/400/409): failover pode seguir.
    if ([400, 401, 403, 409].includes(res.status)) return null;
    return { uncertain: true };
  }
  if (!(await cloudpagApply(order, tx))) return { uncertain: true };
  const copy = tx.pix?.copy_paste ?? tx.pix?.qr_code;
  if (copy && (tx.status === "pending" || tx.status === "paid")) {
    return { pix: { qrcode: copy, copy_paste: copy, expiration: tx.pix?.expiration }, gateway: "cloudpag" };
  }
  if (["failed", "cancelled", "expired"].includes(tx.status)) return null;
  // 202/processing/sem copia-e-cola: consulta a mesma tentativa.
  const queried = await cloudpagQuery(tx.id);
  if (queried && (await cloudpagApply(order, queried))) {
    const qCopy = queried.pix?.copy_paste ?? queried.pix?.qr_code;
    if (qCopy && (queried.status === "pending" || queried.status === "paid")) {
      return { pix: { qrcode: qCopy, copy_paste: qCopy, expiration: queried.pix?.expiration }, gateway: "cloudpag" };
    }
    if (["failed", "cancelled", "expired"].includes(queried.status)) return null;
  }
  return { uncertain: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { code, check } = await req.json();
    // Pedido e configurações em paralelo: são consultas independentes e
    // em sequência somavam tempo à geração do Pix.
    const [order, activeRaw, failoverRaw, simulateDown] = await Promise.all([
      rpc("balao_get_order_internal", { p_code: code }),
      rpc("get_setting", { p_key: "active_gateway" }),
      rpc("get_setting", { p_key: "gateway_failover" }),
      rpc("get_setting", { p_key: "simulate_gateway_down" }),
    ]);
    if (!order) {
      return Response.json({ error: "Pedido não encontrado" }, { status: 404, headers: cors });
    }
    // Consulta de confirmação no servidor (polling da tela de pagamento):
    // se o Pix nasceu na CloudPag, confirma o status na API dela.
    if (check) {
      if (order.cloudpag_transaction_id && CLOUDPAG_KEY) {
        const tx = await cloudpagQuery(order.cloudpag_transaction_id);
        if (tx) await cloudpagApply(order, tx);
      } else if (order.gateway === "cashinpay" && CASHINPAY_KEY) {
        const res = await fetch(`https://api.cashinpaybr.com/api/v1/transactions/${order.code}`, {
          headers: { Authorization: `Bearer ${CASHINPAY_KEY}`, Accept: "application/json", "User-Agent": "Balao/1.0" },
          signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        const found = res?.ok ? await res.json().catch(() => null) : null;
        const cents = Math.round((found?.data?.amount?.cents ?? (found?.data?.amount?.value ?? 0) * 100));
        if (found?.data?.status === "paid" && cents === order.total_cents) {
          await rpc("balao_mark_order_paid", { p_code: order.code });
        }
      }
      const fresh = await rpc("balao_get_order_internal", { p_code: code });
      return Response.json({ status: fresh?.status ?? order.status }, { headers: cors });
    }
    if (order.status !== "aguardando_pagamento") {
      return Response.json({ status: order.status, alreadyPaid: true }, { headers: cors });
    }
    const active = ["masterfy", "cloudpag"].includes(activeRaw) ? activeRaw : "cashinpay";
    const failover = failoverRaw !== false;
    const runners: Record<string, () => Promise<PixResult>> = {
      cashinpay: () => cashinpay(order),
      masterfy: () => masterfy(order),
      cloudpag: () => cloudpag(order, `Pedido ${order.code} - ${order.product}`),
    };
    // Ativo primeiro; CloudPag é a primeira reserva (MasterFy falhou no teste).
    const orderOfTry = [active, ...["cloudpag", "cashinpay", "masterfy"].filter((g) => g !== active)];
    let result: PixResult = null;
    for (const g of orderOfTry) {
      if (g !== active && !failover) break;
      result = simulateDown === g ? null : await runners[g]();
      if (result) break;
    }
    if (result && "uncertain" in result) {
      return Response.json(
        { error: "O Pix está sendo processado. Aguarde alguns segundos e atualize a página.", processing: true },
        { status: 202, headers: cors },
      );
    }
    if (result && order.gateway !== result.gateway) {
      // Registra o gateway sem segurar a resposta ao lead.
      const registro = rpc("balao_set_order_gateway", { p_code: order.code, p_gateway: result.gateway })
        .catch(() => null);
      // deno-lint-ignore no-explicit-any
      const runtime = (globalThis as any).EdgeRuntime;
      if (runtime?.waitUntil) runtime.waitUntil(registro);
      else await registro;
    }
    if (!result) {
      return Response.json(
        { error: "Não foi possível gerar o Pix agora. Tente novamente em instantes." },
        { status: 502, headers: cors },
      );
    }
    return Response.json(
      { pix: result.pix, status: "pending", gateway: result.gateway },
      { headers: cors },
    );
  } catch {
    return Response.json({ error: "Erro ao gerar o Pix" }, { status: 500, headers: cors });
  }
});
