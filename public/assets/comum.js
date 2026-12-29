'use strict';
/* Balão — comum ao editor e ao visitante.
   Backend: mesmo Supabase das lojas, tabelas balao_* separadas.
   Chave publishable pública; total e liberação sempre no servidor. */
const SUPABASE_URL = 'https://tvetgdaeokfsbeeypeos.supabase.co';
const SUPABASE_KEY = 'sb_publishable_G-acTj7LY7g2YI7PwSOwIQ_z4Vdfq_W';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const uid = () => Math.random().toString(36).slice(2, 10);
const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function rpc(fn, args) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.message || 'Erro no servidor');
  return data;
}
async function edgeFn(name, body) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

/* Mesma senha do admin das lojas (hash conferido no servidor) */
async function hashAdmin(password) {
  const data = new TextEncoder().encode(`distribuidora-wap:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* Telefone brasileiro — padrão estrito, nem mais nem menos:
   - código do país 55 opcional (com ou sem "+"); outro país não aceita
   - celular: DDD válido + 9 + 8 dígitos = 11 dígitos (13 com o 55)
   - fixo (só se onlyMobile estiver desligado): DDD válido + número
     começando de 2 a 5 + 7 dígitos = 10 dígitos (12 com o 55)
   - DDD precisa existir no Brasil; letra no meio invalida */
const VALID_DDDS = new Set([
  11,12,13,14,15,16,17,18,19,21,22,24,27,28,31,32,33,34,35,37,38,
  41,42,43,44,45,46,47,48,49,51,53,54,55,61,62,63,64,65,66,67,68,69,
  71,73,74,75,77,79,81,82,83,84,85,86,87,88,89,91,92,93,94,95,96,97,98,99
]);
function validPhone(raw, onlyMobile) {
  const texto = String(raw || '').trim();
  if (/[A-Za-z]/.test(texto)) return null;
  if (texto.startsWith('+') && !texto.startsWith('+55')) return null;
  let d = texto.replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (onlyMobile ? d.length !== 11 : ![10, 11].includes(d.length)) return null;
  if (!VALID_DDDS.has(Number(d.slice(0, 2)))) return null;
  if (d.length === 11 && d[2] !== '9') return null;
  if (d.length === 10 && !/[2-5]/.test(d[2])) return null;
  const pretty = d.length === 11
    ? `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`
    : `(${d.slice(0,2)}) ${d.slice(2,6)}-${d.slice(6)}`;
  return { digits: d, pretty };
}

const STEP_TYPES = {
  text: 'Mensagem', phone: 'Telefone (validação)', photo: 'Foto',
  album: 'Álbum fotos/vídeos', testimonial: 'Depoimento',
  buttons: 'Botões de resposta', link: 'Botão de link',
  timer: 'Temporizador', progress: 'Barra de progresso', animation: 'Animação', checkout: 'Checkout Pix'
};

function newStep(type) {
  const base = { id: uid(), type, waitSec: 0.8, typingSec: 1 };
  return { ...base, ...({
    text: { text: '' },
    phone: { prompt: 'Me passa seu WhatsApp com DDD:', onlyMobile: true,
      invalidText: 'Número inválido, confere o DDD?', successText: 'Anotado: {{telefone}} ✅' },
    /* foto/álbum nascem protegidos: selecionar já mostra borrado na
       prévia (pedido do Fábio); zerar o controle mostra limpo.
       Depoimento nasce limpo, é prova social. */
    photo: { url: '', blur: 18 },
    album: { items: [], blurPhoto: 18, blurVideo: 18 },
    testimonial: { kind: 'image', url: '', caption: '', author: '', city: '', rating: 5, blur: 0,
      items: [{ id: uid(), kind: 'image', url: '', caption: '', author: '', city: '', rating: 5 }] },
    buttons: { text: '', options: [{ label: 'Quero', reply: '' }] },
    link: { text: '', label: 'Abrir', url: 'https://' },
    timer: { title: 'Oferta vale por', durationSec: 300, waitUntilEnd: false },
    /* modelo 'padrao' é o de sempre; 'desbloqueio' é opcional,
       escolhido na etapa — fluxo antigo sem o campo segue padrão */
    progress: { text: 'Preparando tudo pra você...', durationSec: 10, model: 'padrao' },
    /* etapa só de animações prontas (28/12): ele escolhe o modelo,
       ajusta o timer e não precisa subir vídeo nenhum. Sirene, radar
       e timer regressivo (10 min remaining) entraram depois, como
       modelos novos ao lado dos existentes. No timer regressivo,
       countdownAdvance 'seguir' (padrão) deixa a conversa continuar
       com o relógio contando no card; 'aguardar' segura a etapa
       até zerar — escolha dele no editor. */
    animation: { model: 'barra-desbloqueio', text: 'Desbloqueando...', durationSec: 5,
      countdownMin: 10, countdownAdvance: 'seguir' },
    checkout: { product: '', price: 0, bumps: [], expiresMin: 15,
      payerName: '', payerEmail: '', payerDocument: '', payerPhone: '' }
  }[type]) };
}

/* Depoimento com várias mídias (28/12): cada foto/vídeo é um item com
   legenda, nome, cidade e estrelas próprios. Fluxo antigo, com os
   campos soltos na etapa, vira um item só — nada se perde. Os campos
   antigos continuam espelhando o primeiro item por compatibilidade. */
function ensureTestimonialItems(step) {
  if (!Array.isArray(step.items) || !step.items.length) {
    step.items = [{
      id: uid(), kind: step.kind || 'image', url: step.url || '',
      caption: step.caption || '', author: step.author || '',
      city: step.city || '', rating: step.rating ?? 5,
      ...(step.blurred ? { blurred: step.blurred, blurredFor: step.blurredFor } : {}),
      ...(step.blurredVideoUrl ? { blurredVideoUrl: step.blurredVideoUrl,
        blurredVideoFor: step.blurredVideoFor } : {}),
      ...(step.poster ? { poster: step.poster } : {}),
      ...(step.protectedVideo ? { protectedVideo: true } : {}),
    }];
  }
  step.items.forEach(item => {
    item.id ||= uid();
    item.kind = item.kind === 'video' ? 'video' : 'image';
    item.url ||= ''; item.caption ||= ''; item.author ||= ''; item.city ||= '';
    item.rating = Math.min(5, Math.max(0, Number(item.rating ?? 5) || 0));
  });
  syncTestimonialLegacy(step);
  return step.items;
}
function syncTestimonialLegacy(step) {
  const first = Array.isArray(step.items) ? step.items[0] : null;
  if (!first) return;
  step.kind = first.kind; step.url = first.url || '';
  step.caption = first.caption || ''; step.author = first.author || '';
  step.city = first.city || ''; step.rating = first.rating ?? 5;
  if (first.blurred) { step.blurred = first.blurred; step.blurredFor = first.blurredFor; }
  else { delete step.blurred; delete step.blurredFor; }
  if (first.blurredVideoUrl) {
    step.blurredVideoUrl = first.blurredVideoUrl;
    step.blurredVideoFor = first.blurredVideoFor;
  } else { delete step.blurredVideoUrl; delete step.blurredVideoFor; }
  if (first.poster) step.poster = first.poster; else delete step.poster;
  if (first.protectedVideo) step.protectedVideo = true;
  else delete step.protectedVideo;
}
function testimonialItems(step) {
  if (Array.isArray(step.items) && step.items.length) return step.items;
  return [{ kind: step.kind || 'image', url: step.url || '', caption: step.caption || '',
    author: step.author || '', city: step.city || '', rating: step.rating ?? 5,
    poster: step.poster || '', protectedVideo: !!step.protectedVideo }];
}

function exampleFlow() {
  return {
    version: 1, projectName: 'Novo projeto', botName: 'Atendimento',
    avatarUrl: '', welcome: 'Oi! Que bom te ver por aqui!',
    defaultReply: 'Anotado! Se quiser, é só tocar nos botões da conversa que eu te guio.',
    appearance: { theme: 'dark', wallpaper: 'whatsapp', bg: '#0b141a', bubbleBot: '#202c33', bubbleUser: '#005c4b', button: '#00a884' },
    steps: [
      { id: uid(), type: 'text', waitSec: 0.8, typingSec: 1.2, text: 'Deixa eu te mostrar como funciona:' },
      { id: uid(), type: 'buttons', waitSec: 0.8, typingSec: 1.2, text: 'Quer garantir o seu?',
        options: [{ label: 'Quero 🙌', reply: 'Perfeito! Só preciso do seu WhatsApp.' },
                  { label: 'Só olhando', reply: 'Sem problema! Deixa seu WhatsApp que te aviso.' }] },
      { id: uid(), type: 'phone', waitSec: 0.8, typingSec: 1.2, onlyMobile: true,
        prompt: 'Me passa seu WhatsApp com DDD (ex.: 11 98765-4321):',
        invalidText: 'Esse número não parece válido. Confere o DDD e tenta de novo?',
        successText: 'Anotado: {{telefone}} ✅' },
      { id: uid(), type: 'checkout', waitSec: 0.8, typingSec: 1, product: 'Meu produto digital', price: 19.9,
        bumps: [], expiresMin: 15 },
      { id: uid(), type: 'text', waitSec: 0.8, typingSec: 1.2,
        text: 'Pronto! Pagamento confirmado ✅ Te mando os detalhes aqui e no seu WhatsApp {{telefone}}.' }
    ]
  };
}

/* Validação do JSON importado/salvo. Retorna lista de erros (vazia = ok). */
function validateFlow(f) {
  const erros = [];
  if (!f || typeof f !== 'object') return ['Arquivo não é um fluxo válido'];
  if (f.version !== 1) erros.push('version precisa ser 1');
  if (!Array.isArray(f.steps) || !f.steps.length) erros.push('steps precisa ser uma lista com etapas');
  (f.steps || []).forEach((s, i) => {
    const n = `Etapa ${i + 1}`;
    if (!STEP_TYPES[s.type]) erros.push(`${n}: tipo desconhecido "${s.type}"`);
    if (s.type === 'checkout') {
      if (!(Number(s.price) >= 5)) erros.push(`${n}: preço do checkout precisa ser pelo menos R$ 5,00`);
      if (!Array.isArray(s.bumps) || s.bumps.length > 2) erros.push(`${n}: bumps precisa ser lista com no máximo 2`);
      (s.bumps || []).forEach(b => { if (!(Number(b.price) > 0)) erros.push(`${n}: bump "${b.label}" sem preço válido`); });
      /* pagador fixo é opcional (em branco = gerado no servidor);
         se preencher, o formato precisa ser válido pra gateway aceitar */
      if (s.payerEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.payerEmail))
        erros.push(`${n}: e-mail do pagador fixo inválido`);
      const doc = String(s.payerDocument || '').replace(/\D/g, '');
      if (doc && ![11, 14].includes(doc.length))
        erros.push(`${n}: CPF/CNPJ do pagador fixo precisa ter 11 ou 14 dígitos`);
      const tel = String(s.payerPhone || '').replace(/\D/g, '');
      if (tel && ![10, 11].includes(tel.length))
        erros.push(`${n}: telefone do pagador fixo precisa ter DDD + 10 ou 11 dígitos`);
    }
    if (s.type === 'progress' &&
        !(Number.isInteger(Number(s.durationSec)) && Number(s.durationSec) >= 5 && Number(s.durationSec) <= 20))
      erros.push(`${n}: duração da barra de progresso precisa ser de 5 a 20 segundos`);
    if (s.type === 'progress' && s.model && !['padrao', 'desbloqueio'].includes(s.model))
      erros.push(`${n}: modelo da barra precisa ser "padrao" ou "desbloqueio"`);
    if (s.type === 'animation' &&
        !['barra-desbloqueio','circulo-desbloqueio','verificacao','sucesso',
          'sirene','radar','timer-regressivo'].includes(s.model))
      erros.push(`${n}: modelo de animação inválido`);
    if (s.type === 'animation' && s.model !== 'timer-regressivo' &&
        !(Number.isInteger(Number(s.durationSec)) && Number(s.durationSec) >= 3 && Number(s.durationSec) <= 20))
      erros.push(`${n}: duração da animação precisa ser de 3 a 20 segundos`);
    if (s.type === 'animation' && s.model === 'timer-regressivo' &&
        !(Number.isInteger(Number(s.countdownMin)) && Number(s.countdownMin) >= 1 && Number(s.countdownMin) <= 60))
      erros.push(`${n}: timer regressivo precisa ser de 1 a 60 minutos`);
    if (s.type === 'animation' && s.model === 'timer-regressivo' && s.countdownAdvance &&
        !['seguir','aguardar'].includes(s.countdownAdvance))
      erros.push(`${n}: comportamento do timer regressivo inválido`);
    if (s.type === 'testimonial' && s.items !== undefined && !Array.isArray(s.items))
      erros.push(`${n}: depoimentos precisam ser uma lista de cards`);
    if (s.type === 'testimonial') (s.items || []).forEach((item, j) => {
      if (item.pending) erros.push(`${n}: depoimento ${j + 1} ainda não foi enviado para o Supabase`);
      if (item.url && !/^https:\/\//.test(item.url) && !item.url.startsWith('data:'))
        erros.push(`${n}: mídia do depoimento ${j + 1} precisa começar com https://`);
      if (item.kind && !['image','video'].includes(item.kind))
        erros.push(`${n}: tipo de mídia inválido no depoimento ${j + 1}`);
      if (!(Number(item.rating ?? 5) >= 0 && Number(item.rating ?? 5) <= 5))
        erros.push(`${n}: estrelas do depoimento ${j + 1} precisam ser de 0 a 5`);
    });
    if (s.type === 'album' && !Array.isArray(s.items)) erros.push(`${n}: álbum sem items`);
    if (s.type === 'album') (s.items || []).forEach(item => {
      if (item.url && !/^https:\/\//.test(item.url) && !item.url.startsWith('data:'))
        erros.push(`${n}: mídia do álbum precisa começar com https://`);
    });
    if (s.type === 'buttons' && (!Array.isArray(s.options) || !s.options.length)) erros.push(`${n}: botões sem opções`);
    for (const k of ['url']) {
      if (s[k] && !/^https:\/\//.test(s[k]) && !s[k].startsWith('data:')) erros.push(`${n}: link precisa começar com https://`);
    }
    if (s.type === 'link' && s.url && !/^https:\/\//.test(s.url)) erros.push(`${n}: URL do botão precisa começar com https://`);
  });
  const a = f.appearance || {};
  if (a.theme && !['glass','light','dark','auto'].includes(a.theme)) erros.push('Tema inválido');
  if (a.wallpaper && !['whatsapp','none'].includes(a.wallpaper)) erros.push('Papel de parede inválido');
  if (f.avatarUrl && !/^https:\/\//.test(f.avatarUrl) &&
      !/^data:image\/(jpeg|png|webp);base64,/.test(f.avatarUrl))
    erros.push('Foto de perfil precisa ser link https ou foto enviada pelo editor');
  if (f.avatarUrl && f.avatarUrl.length > 200000)
    erros.push('Foto de perfil grande demais; envie de novo pela aba Aparência');
  return erros;
}

/* Aparência aplicada de verdade via variáveis CSS no elemento do chat */
function applyAppearance(phoneEl, appearance) {
  const a = appearance || {};
  let theme = a.theme || 'dark';
  if (theme === 'auto') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  phoneEl.dataset.theme = theme;
  /* papel de parede verde estilo WhatsApp é o padrão (fluxo antigo sem o
     campo também ganha); só some se o Fábio remover na aba Aparência */
  phoneEl.dataset.wallpaper = a.wallpaper === 'none' ? 'none' : 'whatsapp';
  const padroes = theme === 'light'
    ? { bg: '#e7dfd3', bubbleBot: '#ffffff', bubbleUser: '#d9fdd3', button: '#128c7e' }
    : { bg: '#0b141a', bubbleBot: '#202c33', bubbleUser: '#005c4b', button: '#00a884' };
  phoneEl.style.setProperty('--bg', a.bg || padroes.bg);
  phoneEl.style.setProperty('--bubble-bot', a.bubbleBot || padroes.bubbleBot);
  phoneEl.style.setProperty('--bubble-user', a.bubbleUser || padroes.bubbleUser);
  phoneEl.style.setProperty('--button', a.button || padroes.button);
}
