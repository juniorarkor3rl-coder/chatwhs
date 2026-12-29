'use strict';
/* Balão — editor protegido (mesma senha do admin das lojas).
   Vários projetos salvos no Supabase; visitante em /f/<slug>.
   Desfoque: derivada gerada no servidor ao salvar; original nunca
   é entregue ao lead (RPC pública troca pela derivada). */

let flow = exampleFlow();
let slug = '';
let published = false;
let tab = 'flow';
let adminHash = sessionStorage.getItem('balao_admin_hash') || null;
let funnelTest = false;

const field = (label, value, attrs = '') =>
  `<label>${label}</label><input value="${esc(value)}" ${attrs}>`;
const area = (label, value, attrs = '') =>
  `<label>${label}</label><textarea rows="3" ${attrs}>${esc(value)}</textarea>`;

/* ---------- login ---------- */
async function entrar(hash) {
  const flows = await rpc('balao_list_flows', { p_hash: hash });
  adminHash = hash;
  sessionStorage.setItem('balao_admin_hash', hash);
  $('#loginBox').hidden = true;
  $('#app').hidden = false;
  if (flows.length) await abrirProjeto(flows[0].slug);
  else { renderTab(); preview(); }
}
$('#btnLogin').onclick = async () => {
  $('#loginError').textContent = '';
  try { await entrar(await hashAdmin($('#loginPassword').value)); }
  catch { $('#loginError').textContent = 'Senha inválida.'; }
};
$('#loginPassword').onkeydown = e => { if (e.key === 'Enter') $('#btnLogin').click(); };
if (adminHash) entrar(adminHash).catch(() => { sessionStorage.removeItem('balao_admin_hash'); });

/* ---------- projetos ---------- */
async function abrirProjeto(s) {
  const f = await rpc('balao_get_flow', { p_hash: adminHash, p_slug: s });
  if (!f) return;
  flow = f.data; slug = f.slug; published = f.published;
  renderTab(); preview();
}
$('#btnFlows').onclick = async () => {
  const dlg = $('#dlg');
  const flows = await rpc('balao_list_flows', { p_hash: adminHash });
  dlg.innerHTML = '<h3>Projetos salvos</h3>' + (flows.length
    ? flows.map(f => `<div class="row"><button data-id="${esc(f.slug)}" style="text-align:left">
        ${esc(f.name)} <span class="small">/f/${esc(f.slug)} · ${f.published ? 'publicado' : 'rascunho'} ·
        ${new Date(f.updated_at).toLocaleString('pt-BR')}</span></button>
        <button data-del="${esc(f.slug)}" class="noflex" title="Excluir projeto">🗑</button></div>`).join('')
    : '<p class="small">Nenhum projeto salvo ainda.</p>') +
    '<button id="dlgClose">Fechar</button>';
  dlg.showModal();
  $('#dlgClose').onclick = () => dlg.close();
  dlg.querySelectorAll('button[data-id]').forEach(b => b.onclick = async () => {
    dlg.close(); await abrirProjeto(b.dataset.id);
  });
  dlg.querySelectorAll('button[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm(`Excluir o projeto /f/${b.dataset.del}?`)) return;
    await rpc('balao_delete_flow', { p_hash: adminHash, p_slug: b.dataset.del });
    dlg.close();
    if (slug === b.dataset.del) { flow = exampleFlow(); slug = ''; published = false; renderTab(); preview(); }
  });
};
$('#btnNew').onclick = () => { flow = exampleFlow(); slug = ''; published = false; renderTab(); preview(); };

/* ---------- desfoque protegido (derivada borrada no servidor) ----------
   Foto enviada do computador vira WebP, que o servidor não decodifica
   direto; e vídeo protegido precisa de capa. Então o editor (que já
   tem o original do dono) só converte o formato / extrai um quadro do
   vídeo e manda esse quadro para a função balao-media-blur, que faz
   o desfoque no servidor. O lead só recebe a derivada borrada.
   Falha NUNCA fica cacheada: derivada vazia é tentada de novo. */
const derivadasEmCurso = new Map();
/* Depoimentos selecionados e ainda NÃO enviados: o arquivo fica só
   neste navegador, no card, para o Fábio escrever a legenda de cada
   foto antes de subir para o Supabase. Nada disso entra no fluxo salvo. */
const depoimentosPendentes = new Map();
const derivadaMaisRecente = new WeakMap();

/* ALTERNATIVA aplicada em 27/12 após 3 relatos: a derivada borrada é
   gerada AQUI, no navegador do editor, sem depender da função do
   servidor (que falhava com "img.blur is not a function" e deixava só
   o selo no chat). O original é reduzido a uma miniatura minúscula
   (degradada de forma irreversível) e ampliado com desfoque; essa
   derivada pronta é guardada no fluxo e é só ela que o visitante
   recebe (a RPC pública troca a URL original por ela). */
function derivadaLocal(desenhavel, largura, altura, blur) {
  const mini = document.createElement('canvas');
  /* Proporcional de verdade (27/12): aliviar o controle precisa
     aliviar a derivada. Antes a miniatura ia só de 55px (blur 1) a
     26px (blur 30) e o CSS somava 14px fixos — arrastar de 18 para
     5 quase não mudava nada na tela. Agora: blur 1 ≈ 219px de
     miniatura, 5 ≈ 152, 10 ≈ 97, 18 ≈ 47, 30 ≈ 16. A derivada
     continua degradada de forma irreversível (nunca é o original),
     só que no nível que o dono escolheu no controle. */
  const nivel = Math.min(30, Math.max(1, Number(blur) || 12));
  const alvoMini = Math.max(16, Math.round(240 * Math.exp(-nivel / 11)));
  const escalaMini = Math.min(1, alvoMini / Math.max(largura, altura));
  /* sem mínimo por lado: mínimo fixo deformava foto muito panorâmica
     ou muito em pé; a proporção original manda (28/12) */
  mini.width = Math.max(1, Math.round(largura * escalaMini));
  mini.height = Math.max(1, Math.round(altura * escalaMini));
  mini.getContext('2d').drawImage(desenhavel, 0, 0, mini.width, mini.height);
  const saida = document.createElement('canvas');
  const escalaSaida = Math.min(1, 360 / Math.max(largura, altura));
  saida.width = Math.max(1, Math.round(largura * escalaSaida));
  saida.height = Math.max(1, Math.round(altura * escalaSaida));
  const ctx = saida.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  try { ctx.filter = `blur(${(nivel * 0.55).toFixed(1)}px)`; } catch {}
  ctx.drawImage(mini, -12, -12, saida.width + 24, saida.height + 24);
  return saida.toDataURL('image/jpeg', 0.62);
}
async function fotoDerivada(url, blur) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((ok, erro) => { img.onload = ok; img.onerror = erro; img.src = url; });
  if (!img.naturalWidth) throw new Error('foto sem imagem');
  return derivadaLocal(img, img.naturalWidth, img.naturalHeight, blur);
}
async function capaDerivada(url, blur) {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  await new Promise((ok, erro) => {
    const limite = setTimeout(() => erro(new Error('tempo esgotado')), 20000);
    video.onloadedmetadata = () => {
      const alvo = Math.min(1, (video.duration || 2) / 2);
      video.onseeked = () => { clearTimeout(limite); ok(); };
      try { video.currentTime = alvo; } catch { clearTimeout(limite); ok(); }
    };
    video.onerror = () => { clearTimeout(limite); erro(new Error('não carregou')); };
    video.src = url;
  });
  if (!video.videoWidth) throw new Error('vídeo sem imagem');
  return derivadaLocal(video, video.videoWidth, video.videoHeight, blur);
}
/* Derivada a partir do ARQUIVO LOCAL, no ato da seleção (27/12, pedido
   do Fábio: borrado correto logo depois de selecionar as fotos).
   Não espera upload, não busca a foto de volta pela URL remota e não
   depende de CORS nem do servidor: a prévia já nasce borrada. */
async function derivadaDoArquivo(file, blur) {
  if (!(blur > 0) || !file) return '';
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith('video/')) return await capaDerivada(url, blur);
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      try { return derivadaLocal(bmp, bmp.width, bmp.height, blur); }
      finally { bmp.close?.(); }
    } catch { return await fotoDerivada(url, blur); }
  } finally { URL.revokeObjectURL(url); }
}
/* Vídeo protegido em MOVIMENTO (28/12): o Fábio quer o vídeo rodando
   borrado no chat, não uma capa parada. Gera uma derivada curta
   (até 10s, o loop do chat), sem áudio, miniatura degradada ampliada
   com desfoque — irreversível, nunca é o original. Essa derivada é
   enviada ao bucket e é só ela que o visitante recebe. */
async function videoBorradoBlob(url, blur, avisar = () => {}) {
  const nivel = Math.min(30, Math.max(1, Number(blur) || 12));
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  await new Promise((ok, erro) => {
    const limite = setTimeout(() => erro(new Error('tempo esgotado')), 20000);
    video.onloadedmetadata = () => { clearTimeout(limite); ok(); };
    video.onerror = () => { clearTimeout(limite); erro(new Error('não carregou')); };
    video.src = url;
  });
  if (!video.videoWidth) throw new Error('vídeo sem imagem');
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
    .find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
  if (!mime) throw new Error('navegador sem gravador de vídeo');
  const alvoMini = Math.max(16, Math.round(240 * Math.exp(-nivel / 11)));
  const escalaMini = Math.min(1, alvoMini / Math.max(video.videoWidth, video.videoHeight));
  const mini = document.createElement('canvas');
  mini.width = Math.max(2, Math.round(video.videoWidth * escalaMini / 2) * 2);
  mini.height = Math.max(2, Math.round(video.videoHeight * escalaMini / 2) * 2);
  const escalaSaida = Math.min(1, 360 / Math.max(video.videoWidth, video.videoHeight));
  const saida = document.createElement('canvas');
  saida.width = Math.max(2, Math.round(video.videoWidth * escalaSaida / 2) * 2);
  saida.height = Math.max(2, Math.round(video.videoHeight * escalaSaida / 2) * 2);
  const mctx = mini.getContext('2d'), ctx = saida.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  const desenhar = () => {
    mctx.drawImage(video, 0, 0, mini.width, mini.height);
    try { ctx.filter = `blur(${(nivel * 0.55).toFixed(1)}px)`; } catch {}
    ctx.drawImage(mini, -12, -12, saida.width + 24, saida.height + 24);
  };
  desenhar();
  const stream = saida.captureStream(15);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 350000 });
  const pedacos = [];
  rec.ondataavailable = e => { if (e.data.size) pedacos.push(e.data); };
  const fim = new Promise(r => { rec.onstop = r; });
  const duracao = Math.min(10, isFinite(video.duration) && video.duration > 0 ? video.duration : 10);
  let desenhando = true;
  const loop = () => { if (!desenhando) return; desenhar(); requestAnimationFrame(loop); };
  const relogio = setInterval(() =>
    avisar(`Gerando vídeo borrado... ${Math.min(99, Math.round(video.currentTime / duracao * 100))}%`), 500);
  try {
    rec.start(500); loop();
    await video.play();
    await new Promise(r => {
      const checar = setInterval(() => {
        if (video.ended || video.currentTime >= duracao) { clearInterval(checar); r(); }
      }, 100);
      video.onended = () => { clearInterval(checar); r(); };
    });
  } finally {
    clearInterval(relogio); desenhando = false;
    try { video.pause(); } catch {}
    if (rec.state !== 'inactive') rec.stop();
  }
  await fim;
  const blob = new Blob(pedacos, { type: mime.split(';')[0] });
  if (!blob.size) throw new Error('derivada de vídeo vazia');
  return blob;
}
async function gerarVideoBorrado(url, blur, avisar) {
  const blob = await videoBorradoBlob(url, blur, avisar);
  const ext = blob.type === 'video/mp4' ? 'mp4' : 'webm';
  const enviado = await enviarMidia(
    new File([blob], `borrado.${ext}`, { type: blob.type }), avisar || (() => {}));
  return enviado.url;
}
async function gerarDerivada(url, kind, blur) {
  /* caminho principal: local, no navegador do dono */
  try {
    return kind === 'video' ? await capaDerivada(url, blur) : await fotoDerivada(url, blur);
  } catch (eLocal) {
    /* link externo sem CORS: último recurso é o servidor buscar a URL */
    const { ok, data } = await edgeFn('balao-media-blur', { hash: adminHash, blur, url });
    if (ok && data?.dataUrl) return data.dataUrl;
    throw new Error(data?.error || eLocal.message || 'não foi possível gerar a versão borrada');
  }
}
async function ensureDerivatives() {
  const jobs = [];
  const pedir = (holder, url, kind, blur) => {
    const chave = `${url}|${kind}|${blur}`;
    if (!(blur > 0 && url)) return;
    /* aceita também a chave antiga (url|blur) de derivada já gerada */
    const posterOk = holder.blurred &&
      (holder.blurredFor === chave || holder.blurredFor === `${url}|${blur}`);
    const videoOk = kind !== 'video' ||
      (holder.blurredVideoUrl && holder.blurredVideoFor === chave);
    if (posterOk && videoOk) { holder.blurredFor = chave; return; }
    const pedido = (derivadaMaisRecente.get(holder) || 0) + 1;
    derivadaMaisRecente.set(holder, pedido);
    jobs.push(async () => {
      if (!posterOk && !derivadasEmCurso.has(chave)) {
        derivadasEmCurso.set(chave, (async () => {
          try { return await gerarDerivada(url, kind, blur); }
          catch { await sleep(800); return gerarDerivada(url, kind, blur); }
        })().finally(() => derivadasEmCurso.delete(chave)));
      }
      try {
        const pronta = posterOk ? holder.blurred : await derivadasEmCurso.get(chave);
        /* arrastou o controle de novo enquanto gerava: só o pedido
           mais recente grava, para o nível antigo não voltar por cima */
        if (derivadaMaisRecente.get(holder) !== pedido) return;
        holder.blurred = pronta;
        holder.blurredFor = chave; delete holder.blurredError;
        /* vídeo protegido: derivada em movimento, para rodar borrado
           no chat em loop de 10s (não só a capa parada) */
        if (kind === 'video' && !videoOk) {
          holder.blurredVideoUrl = await gerarVideoBorrado(url, blur);
          if (derivadaMaisRecente.get(holder) !== pedido) return;
          holder.blurredVideoFor = chave;
        }
      } catch (e) {
        if (derivadaMaisRecente.get(holder) !== pedido) return;
        /* falhou: não cacheia a falha (tenta de novo na próxima prévia).
           Derivada anterior da MESMA mídia continua valendo. */
        if (!holder.blurredFor?.startsWith(`${url}|`)) {
          holder.blurred = ''; delete holder.blurredFor;
        }
        holder.blurredError = e.message;
      }
    });
  };
  for (const step of flow.steps) {
    if (step.type === 'photo') pedir(step, step.url, step.kind || (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(step.url || '') ? 'video' : 'image'), step.blur || 0);
    if (step.type === 'testimonial') for (const item of ensureTestimonialItems(step)) {
      if (item.pending) {
        const pendente = depoimentosPendentes.get(item.localId);
        const chave = `pending:${item.localId}|${item.kind}|${step.blur || 0}`;
        if (pendente && step.blur > 0 && item.blurredFor !== chave) {
          jobs.push(async () => {
            try {
              item.blurred = await derivadaDoArquivo(pendente.file, step.blur);
              item.blurredFor = chave; delete item.blurredError;
            } catch (e) { item.blurredError = e.message; }
            syncTestimonialLegacy(step);
          });
        }
      } else pedir(item, item.url, item.kind, step.blur || 0);
    }
    if (step.type === 'album') for (const item of step.items || [])
      pedir(item, item.url, item.kind,
        item.kind === 'video' ? step.blurVideo || 0 : step.blurPhoto || 0);
  }
  /* uma de cada vez: várias gerações pesadas ao mesmo tempo no
     servidor faziam a derivada falhar e sobrar só o selo no chat */
  for (const job of jobs) await job();
}
/* quantas mídias protegidas ainda estão sem derivada borrada */
function derivadasFaltando() {
  let faltam = 0;
  const conferir = (holder, url, blur, kind) => {
    if (blur > 0 && url && (!holder.blurred ||
        (kind === 'video' && !holder.blurredVideoUrl))) faltam++;
  };
  for (const step of flow.steps) {
    if (step.type === 'photo')
      conferir(step, step.url, step.blur || 0, step.kind);
    if (step.type === 'testimonial') for (const item of ensureTestimonialItems(step))
      if (!item.pending) conferir(item, item.url, step.blur || 0, item.kind);
    if (step.type === 'album') for (const item of step.items || [])
      conferir(item, item.url,
        item.kind === 'video' ? step.blurVideo || 0 : step.blurPhoto || 0, item.kind);
  }
  return faltam;
}
/* Cópia da prévia: igual ao que o lead recebe (sem originais borrados) */
function visitorFlow() {
  const copy = JSON.parse(JSON.stringify(flow));
  const proteger = (holder, blur) => {
    if (!(blur > 0)) return;
    if (holder.kind === 'video' && holder.blurredVideoUrl) {
      holder.poster = holder.blurred || '';
      holder.url = holder.blurredVideoUrl;
      holder.protectedVideo = true;
    } else {
      holder.url = holder.blurred || '';
      delete holder.protectedVideo;
    }
  };
  for (const step of copy.steps) {
    if (step.type === 'photo') proteger(step, step.blur || 0);
    if (step.type === 'testimonial') {
      for (const item of ensureTestimonialItems(step)) {
        if (item.pending && !(step.blur > 0)) {
          const pendente = depoimentosPendentes.get(item.localId);
          if (pendente) item.url = pendente.previewUrl;
        }
        proteger(item, step.blur || 0);
        delete item.pending; delete item.localId; delete item.fileName;
      }
      /* campos antigos espelham o primeiro card já protegido:
         o original não vaza nem pelo formato legado */
      syncTestimonialLegacy(step);
    }
    if (step.type === 'album') for (const item of step.items || [])
      proteger(item, item.kind === 'image' ? step.blurPhoto : step.blurVideo);
    delete step.blurred; delete step.blurredFor; delete step.blurredError;
    delete step.blurredVideoUrl; delete step.blurredVideoFor;
    (step.items || []).forEach(i => {
      delete i.blurred; delete i.blurredFor; delete i.blurredError;
      delete i.blurredVideoUrl; delete i.blurredVideoFor;
    });
  }
  return copy;
}

/* ---------- salvar / exportar / importar ---------- */
$('#btnSave').onclick = async e => {
  const erros = validateFlow(flow);
  if (!slug) erros.push('Defina o endereço do projeto na aba Ajustes (ex.: meu-produto)');
  if (erros.length) return alert('Corrija antes de salvar:\n- ' + erros.join('\n- '));
  e.target.disabled = true; e.target.textContent = 'Salvando...';
  try {
    await ensureDerivatives();
    const faltam = derivadasFaltando();
    if (faltam && !confirm(`Não consegui gerar a versão borrada de ${faltam} mídia(s) protegida(s). ` +
      'No chat do visitante ela apareceria só com o selo 🔒, sem a imagem borrada. Salvar mesmo assim?')) {
      e.target.disabled = false; e.target.textContent = 'Salvar';
      return;
    }
    await rpc('balao_save_flow', {
      p_hash: adminHash, p_slug: slug, p_name: flow.projectName,
      p_data: flow, p_published: published,
    });
    syncHead();
    alert(published
      ? `Projeto salvo e publicado ✓\nLink do visitante: ${location.origin}/f/${slug}`
      : 'Projeto salvo como rascunho ✓\nPublique na aba Ajustes para o link funcionar.');
  } catch (err) { alert('Erro ao salvar: ' + err.message); }
  e.target.disabled = false; e.target.textContent = 'Salvar';
};
$('#btnExport').onclick = async () => {
  const errosExport = validateFlow(flow);
  if (errosExport.length) return alert('Corrija antes de exportar:\n- ' + errosExport.join('\n- '));
  await ensureDerivatives();
  const blob = new Blob([JSON.stringify(flow, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (slug || flow.projectName.replace(/[^\w-]+/g, '-').toLowerCase()) + '.json';
  a.click(); URL.revokeObjectURL(a.href);
};
$('#btnImport').onclick = () => $('#importFile').click();
$('#importFile').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const erros = validateFlow(data);
    if (erros.length) return alert('Arquivo recusado:\n- ' + erros.join('\n- '));
    flow = data; slug = ''; published = false;
    renderTab(); preview();
    alert('Fluxo importado. Defina o endereço na aba Ajustes e salve.');
  } catch { alert('Arquivo inválido: não é um JSON de fluxo do Balão.'); }
  e.target.value = '';
};

/* Foto de perfil enviada do aparelho: recorta quadrada e reduz para
   no máximo 256px, guardada leve no próprio fluxo (data URL pequena). */
async function processarFotoPerfil(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, erro) => {
      const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = url;
    });
    for (const [lado, qualidade] of [[256, 0.85], [192, 0.8], [160, 0.75]]) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = lado;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#202c33'; ctx.fillRect(0, 0, lado, lado);
      const corte = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, (img.naturalWidth - corte) / 2, (img.naturalHeight - corte) / 2,
        corte, corte, 0, 0, lado, lado);
      const dataUrl = canvas.toDataURL('image/jpeg', qualidade);
      if (dataUrl.length <= 180000) return dataUrl;
    }
    throw new Error('foto grande demais');
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- envio de foto/vídeo do computador ----------
   Reduz no navegador antes de enviar e guarda no bucket próprio
   balao-media (função balao-media-upload, escrita só com a senha).
   O fluxo guarda só a URL. Foto: máx. 1280px, WebP leve.
   Vídeo: até 16 MB vai como está; acima disso é comprimido aqui
   (leva o tempo do vídeo) para caber no celular do lead. */
const fmtTamanho = bytes => bytes >= 1024 * 1024
  ? (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB'
  : Math.max(1, Math.round(bytes / 1024)) + ' KB';

async function reduzirFoto(file) {
  if (file.type === 'image/gif') {
    if (file.size > 4 * 1024 * 1024)
      throw new Error('GIF maior que 4 MB. Envie um GIF menor ou uma foto JPG/PNG.');
    return file;
  }
  if (file.size > 25 * 1024 * 1024)
    throw new Error('Foto maior que 25 MB. Reduza a foto e tente de novo.');
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    const url = URL.createObjectURL(file);
    try {
      bmp = await new Promise((ok, erro) => {
        const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = url;
      });
    } catch { throw new Error('Não consegui ler essa foto. Envie JPG, PNG ou WebP.'); }
    finally { URL.revokeObjectURL(url); }
  }
  const largura = bmp.width || bmp.naturalWidth, altura = bmp.height || bmp.naturalHeight;
  let menor = null;
  for (const [maxLado, qualidade] of [[1280, 0.82], [1080, 0.75], [900, 0.68], [720, 0.6]]) {
    const escala = Math.min(1, maxLado / Math.max(largura, altura));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(largura * escala));
    canvas.height = Math.max(1, Math.round(altura * escala));
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    let blob = await new Promise(r => canvas.toBlob(r, 'image/webp', qualidade));
    if (!blob || blob.type !== 'image/webp')
      blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', qualidade));
    if (blob && (!menor || blob.size < menor.size)) menor = blob;
    if (blob && blob.size <= 700 * 1024) break;
  }
  if (!menor) throw new Error('Não consegui reduzir essa foto. Tente outra imagem.');
  return menor;
}

function infoVideo(file) {
  return new Promise((ok, erro) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      const info = { duracao: v.duration, largura: v.videoWidth, altura: v.videoHeight };
      URL.revokeObjectURL(url); ok(info);
    };
    v.onerror = () => { URL.revokeObjectURL(url); erro(new Error('Não consegui ler esse vídeo. Envie MP4, WebM ou MOV.')); };
    v.src = url;
  });
}

async function comprimirVideo(file, avisar) {
  const info = await infoVideo(file);
  if (!info.duracao || !isFinite(info.duracao))
    throw new Error('Não consegui medir a duração desse vídeo. Envie MP4 ou WebM.');
  if (info.duracao > 180)
    throw new Error('Vídeo maior que 16 MB e com mais de 3 minutos. Corte ou reduza o vídeo para até 16 MB e tente de novo.');
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    .find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
  if (!mime)
    throw new Error('Este navegador não consegue comprimir vídeo. Reduza o vídeo para até 16 MB e tente de novo.');
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url; video.playsInline = true;
  await new Promise((ok, erro) => { video.onloadedmetadata = ok; video.onerror = erro; });
  const escala = Math.min(1, 720 / Math.max(info.largura, info.altura));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(info.largura * escala / 2) * 2);
  canvas.height = Math.max(2, Math.round(info.altura * escala / 2) * 2);
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  try {
    const audioCtx = new AudioContext();
    const destino = audioCtx.createMediaStreamDestination();
    audioCtx.createMediaElementSource(video).connect(destino);
    destino.stream.getAudioTracks().forEach(t => stream.addTrack(t));
  } catch { /* sem áudio capturável: segue só com imagem */ }
  const alvoBps = Math.min(1600000, Math.max(400000, 14 * 1024 * 1024 * 8 / info.duracao));
  const rec = new MediaRecorder(stream, {
    mimeType: mime, videoBitsPerSecond: Math.max(300000, alvoBps - 96000), audioBitsPerSecond: 96000,
  });
  const pedacos = [];
  rec.ondataavailable = e => { if (e.data.size) pedacos.push(e.data); };
  const fim = new Promise(r => { rec.onstop = r; });
  let desenhando = true;
  const desenhar = () => {
    if (!desenhando) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    requestAnimationFrame(desenhar);
  };
  const relogio = setInterval(() =>
    avisar(`Comprimindo vídeo... ${Math.min(99, Math.round(video.currentTime / info.duracao * 100))}% (leva o tempo do vídeo, não feche a aba)`), 500);
  try {
    rec.start(1000); desenhar();
    await video.play();
    await new Promise(r => { video.onended = r; });
  } finally {
    clearInterval(relogio); desenhando = false;
    if (rec.state !== 'inactive') rec.stop();
    URL.revokeObjectURL(url);
  }
  await fim;
  const blob = new Blob(pedacos, { type: mime.split(';')[0] });
  if (!blob.size) throw new Error('A compressão do vídeo falhou. Reduza o vídeo para até 16 MB e tente de novo.');
  if (blob.size > 20 * 1024 * 1024)
    throw new Error('Mesmo comprimido o vídeo passou de 20 MB. Corte o vídeo e tente de novo.');
  return blob.size < file.size ? blob : file;
}

async function enviarMidia(file, avisar) {
  const ehVideo = file.type.startsWith('video/');
  if (!ehVideo && !file.type.startsWith('image/'))
    throw new Error('Arquivo não aceito. Envie foto (JPG, PNG, WebP, GIF) ou vídeo (MP4, WebM, MOV).');
  let blob = file;
  if (ehVideo) {
    if (file.size > 200 * 1024 * 1024)
      throw new Error('Vídeo maior que 200 MB. Reduza o vídeo e tente de novo.');
    if (file.size > 16 * 1024 * 1024) blob = await comprimirVideo(file, avisar);
  } else {
    avisar('Reduzindo foto...');
    blob = await reduzirFoto(file);
  }
  avisar(`Enviando (${fmtTamanho(blob.size)})...`);
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v' }[blob.type] || 'bin';
  const form = new FormData();
  form.append('hash', adminHash);
  form.append('file', blob, `midia.${ext}`);
  const res = await fetch(`${SUPABASE_URL}/functions/v1/balao-media-upload`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.url) throw new Error(data?.error || 'Falha ao enviar. Confira a conexão e tente de novo.');
  return { ...data, originalSize: file.size };
}

const uploadRow = (chave, rotulo, accept, multiple = false, nota = '') =>
  `<div class="uploadRow">
     <button type="button" data-upload="${chave}">📁 ${rotulo}</button>
     <input type="file" data-upload-file="${chave}" accept="${accept}" ${multiple ? 'multiple' : ''} hidden>
     <span class="uploadStatus" data-upload-status="${chave}"></span>
   </div>
   <p class="small">${nota || 'Ou arraste os arquivos para esta etapa. Foto é reduzida para no máximo 1280px; vídeo até 16 MB vai como está, acima disso é comprimido aqui. Várias fotos de uma vez aparecem agrupadas de 2 em 2 no chat.'}</p>`;

/* ---------- editor de etapas ---------- */
function stepEditor(step, i) {
  const common = `<div class="row">
      <div><label>Espera (s)</label><input type="number" step="0.1" min="0" data-k="waitSec" value="${step.waitSec}"></div>
      <div><label>Digitando (s)</label><input type="number" step="0.1" min="0" data-k="typingSec" value="${step.typingSec}"></div>
    </div>`;
  let body = '';
  if (step.type === 'text') body = area('Mensagem', step.text, 'data-k="text"');
  if (step.type === 'phone') body =
    area('Pergunta', step.prompt, 'data-k="prompt"') +
    `<label><input type="checkbox" data-k="onlyMobile" ${step.onlyMobile ? 'checked' : ''} style="width:auto"> Só celular (11 dígitos)</label>` +
    field('Mensagem se inválido', step.invalidText, 'data-k="invalidText"') +
    field('Mensagem de sucesso ({{telefone}})', step.successText, 'data-k="successText"');
  if (step.type === 'photo') body =
    field('Link da foto/vídeo (https)', step.url, 'data-k="url"') +
    uploadRow('photo', 'Enviar foto(s)/vídeo do computador', 'image/*,video/*', true) +
    `<label>Desfoque protegido: <b>${step.blur || 0}px</b></label>
     <input type="range" min="0" max="30" data-k="blur" value="${step.blur || 0}">
     ${step.blur > 0 ? '<div class="ok">🔒 Protegida no nível escolhido: quanto menor o número, mais dá para reconhecer. Alivie ou aumente no controle e veja na prévia; salve para valer no link do visitante. O lead nunca recebe o original.</div>' : '<div class="warn">Sem desfoque: o lead vê a foto original. Suba o controle para proteger.</div>'}`;
  if (step.type === 'album') body =
    uploadRow('album', 'Enviar várias fotos/vídeos de uma vez', 'image/*,video/*', true) +
    ((step.items || []).length ? `<div class="albumThumbs">${step.items.map((item, j) =>
      `<div class="albumThumb">${(item.kind === 'video' ? step.blurVideo : step.blurPhoto) > 0 && item.blurred
        ? `<img class="borrada" style="filter:blur(${(((item.kind === 'video' ? step.blurVideo : step.blurPhoto) || 0) * 0.28).toFixed(1)}px) saturate(.92)" src="${esc(item.blurred)}" alt=""><span class="thumbLock">🔒</span>`
        : item.kind === 'video'
        ? `<video src="${esc(item.url)}" preload="metadata" muted playsinline></video>`
        : `<img src="${esc(item.url)}" alt="">`}
        <button type="button" data-remove-item="${j}" title="Remover do álbum">✕</button></div>`).join('')}</div>` : '') +
    area('Mídias (uma por linha; vídeo termina em .mp4/.webm)', (step.items || []).map(x => x.url).join('\n'), 'data-k="itemsText"') +
    `<label>Desfoque das fotos: <b>${step.blurPhoto || 0}px</b></label>
     <input type="range" min="0" max="30" data-k="blurPhoto" value="${step.blurPhoto || 0}">
     <label>Desfoque dos vídeos: <b>${step.blurVideo || 0}px</b></label>
     <input type="range" min="0" max="30" data-k="blurVideo" value="${step.blurVideo || 0}">
     ${(step.blurPhoto > 0 || step.blurVideo > 0) ? '<div class="ok">🔒 Protegido no nível escolhido: quanto menor o número, mais dá para reconhecer. Alivie ou aumente nos controles e veja na prévia; salve para valer no link do visitante. Vídeo protegido roda borrado em loop de 10s no chat, sem o original ir para o lead.</div>' : '<div class="warn">Sem desfoque: o lead vê as mídias originais. Suba os controles para proteger.</div>'}`;
  if (step.type === 'testimonial') {
    /* Um card por depoimento (28/12): selecionar 4 fotos cria 4 cards,
       cada um com a foto disposta e a legenda embaixo dela, editável
       ANTES de subir para o Supabase — o envio só acontece no botão
       "Enviar depoimentos". Nome, cidade e estrelas também são de
       cada card. Depoimento antigo de uma mídia vira o primeiro card. */
    const items = ensureTestimonialItems(step);
    const pendentes = items.filter(item => item.pending).length;
    const card = (item, j) => {
      const pendente = item.pending ? depoimentosPendentes.get(item.localId) : null;
      const fonte = pendente?.previewUrl || item.url;
      const borrado = step.blur > 0 && item.blurred;
      const previa = borrado
        ? `<img class="borrada" style="filter:blur(${((step.blur || 0) * 0.28).toFixed(1)}px) saturate(.92)" src="${esc(item.blurred)}" alt=""><span class="thumbLock">🔒</span>`
        : fonte && item.kind === 'video'
        ? `<video src="${esc(fonte)}" preload="metadata" muted playsinline></video>`
        : fonte ? `<img src="${esc(fonte)}" alt="">`
        : '<div class="testimonialEmpty">Sem foto/vídeo ainda</div>';
      const estado = item.pending
        ? '⏳ aguardando envio — escreva a legenda e depois envie'
        : item.url ? '✓ mídia pronta' : 'adicione a mídia deste depoimento';
      return `<div class="testimonialCard" data-t-card="${j}">
        <div class="testimonialCardHead"><b>Depoimento ${j + 1}</b>
          <span class="small">${estado}</span>
          <button type="button" data-t-act="up" data-t-i="${j}" title="Subir">↑</button>
          <button type="button" data-t-act="down" data-t-i="${j}" title="Descer">↓</button>
          <button type="button" data-t-act="del" data-t-i="${j}" title="Remover este depoimento">🗑</button></div>
        <div class="testimonialPreview">${previa}</div>
        <label>Legenda deste depoimento (fala do cliente)</label>
        <textarea rows="3" data-tk="caption" data-t-i="${j}"
          placeholder="Ex.: Chegou certinho e funcionou de primeira!">${esc(item.caption)}</textarea>
        <div class="row"><div><label>Nome</label>
            <input value="${esc(item.author)}" data-tk="author" data-t-i="${j}"></div>
          <div><label>Cidade</label>
            <input value="${esc(item.city)}" data-tk="city" data-t-i="${j}"></div>
          <div><label>Estrelas (0–5)</label>
            <input value="${item.rating}" data-tk="rating" data-t-i="${j}" type="number" min="0" max="5"></div></div>
        <label>Tipo de mídia</label><select data-tk="kind" data-t-i="${j}">
          <option value="image" ${item.kind === 'image' ? 'selected' : ''}>Foto</option>
          <option value="video" ${item.kind === 'video' ? 'selected' : ''}>Vídeo</option></select>
        <label>Link da foto/vídeo (https)</label>
        <input value="${item.pending ? '' : esc(item.url)}" data-tk="url" data-t-i="${j}"
          placeholder="${item.pending ? esc(item.fileName || 'arquivo selecionado, ainda não enviado') : 'https://...'}">
        <div class="uploadRow">
          <button type="button" data-t-upload="${j}">📁 ${item.url || item.pending ? 'Trocar foto/vídeo' : 'Escolher foto/vídeo'}</button>
          <input type="file" data-t-file="${j}" accept="image/*,video/*" multiple hidden>
          <span class="uploadStatus" data-t-status="${j}"></span>
        </div>
      </div>`;
    };
    body =
      uploadRow('testimonial', 'Selecionar várias fotos/vídeos de uma vez', 'image/*,video/*', true,
        'Selecione, por exemplo, as 4 fotos: cada uma entra no seu card abaixo, com a legenda embaixo dela. Nada sobe para o Supabase até você conferir as legendas e tocar em “Enviar depoimentos”. Foto é reduzida para no máximo 1280px; vídeo até 16 MB vai como está, acima disso é comprimido aqui.') +
      `<div class="testimonialCards">${items.map(card).join('')}</div>
       <button type="button" class="addStep" data-t-add>＋ Adicionar outro depoimento</button>
       ${pendentes ? `<button type="button" class="primary testimonialSend" data-t-send>
          Enviar ${pendentes} depoimento(s) para o Supabase</button>
        <p class="small">Confira a legenda, o nome e as estrelas de cada card antes de enviar. Depois do envio, dá para continuar editando a legenda aqui e salvar o projeto.</p>` : ''}
       <label>Desfoque protegido (vale para todos os depoimentos): <b>${step.blur || 0}px</b></label>
       <input type="range" min="0" max="30" data-k="blur" value="${step.blur || 0}">
       ${step.blur > 0 ? '<div class="ok">🔒 Protegido no nível escolhido: quanto menor o número, mais dá para reconhecer. Veja na prévia e salve para valer no visitante. O lead nunca recebe o original.</div>' : ''}`;
  }
  if (step.type === 'buttons') body =
    area('Pergunta', step.text, 'data-k="text"') +
    area('Botões (um por linha: Rótulo | resposta)', step.options.map(o => `${o.label} | ${o.reply}`).join('\n'), 'data-k="optionsText"');
  if (step.type === 'link') body =
    area('Texto', step.text, 'data-k="text"') +
    field('Rótulo do botão', step.label, 'data-k="label"') +
    field('URL (https)', step.url, 'data-k="url"');
  if (step.type === 'timer') body =
    field('Título', step.title, 'data-k="title"') +
    field('Duração (segundos)', step.durationSec, 'data-k="durationSec" type="number" min="1"') +
    `<label><input type="checkbox" data-k="waitUntilEnd" ${step.waitUntilEnd ? 'checked' : ''} style="width:auto"> Aguardar terminar antes de seguir</label>`;
  if (step.type === 'progress') body =
    area('Texto acima da barra', step.text, 'data-k="text"') +
    `<label>Modelo da barra</label><select data-k="model">
       <option value="padrao" ${step.model !== 'desbloqueio' ? 'selected' : ''}>Padrão — 🟢 verde → 🟡 amarela → 🔴 vermelha</option>
       <option value="desbloqueio" ${step.model === 'desbloqueio' ? 'selected' : ''}>Desbloqueio — 🔴 vermelha → 🟡 amarela → 🟢 verde + cadeado aberto 🔓 no final</option>
     </select>
     <label>Timer — duração da barra (5 a 20 segundos)</label><select data-k="durationSec">
       ${Array.from({ length: 16 }, (_, k) => k + 5).map(s =>
         `<option value="${s}" ${Number(step.durationSec) === s ? 'selected' : ''}>${s} segundos</option>`).join('')}
     </select>
     <div class="ok">${step.model === 'desbloqueio'
       ? '🔴→🟡→🟢 Modelo Desbloqueio: enche começando vermelha e terminando verde. No 100%, o cadeado abre 🔓, segura um instante e a conversa segue sozinha.'
       : '🟢→🟡→🔴 Modelo Padrão, o de sempre: enche começando verde e terminando vermelha. Ao chegar em 100%, a conversa segue sozinha para a próxima etapa.'}</div>`;
  if (step.type === 'animation') body =
    `<label>Modelo de animação</label><select data-k="model">
       <option value="barra-desbloqueio" ${step.model === 'barra-desbloqueio' ? 'selected' : ''}>🔓 Barra de desbloqueio — vermelha → amarela → verde + cadeado aberto</option>
       <option value="circulo-desbloqueio" ${step.model === 'circulo-desbloqueio' ? 'selected' : ''}>⭕ Círculo de desbloqueio — 0 a 100 + cadeado aberto</option>
       <option value="verificacao" ${step.model === 'verificacao' ? 'selected' : ''}>🛡️ Verificação — escudo pulsando + conferindo</option>
       <option value="sucesso" ${step.model === 'sucesso' ? 'selected' : ''}>✅ Sucesso — círculo verde com check</option>
       <option value="sirene" ${step.model === 'sirene' ? 'selected' : ''}>🚨 Sirene animada — alerta piscando e girando luz</option>
       <option value="radar" ${step.model === 'radar' ? 'selected' : ''}>📡 Radar circular — varredura girando com pontos</option>
       <option value="timer-regressivo" ${step.model === 'timer-regressivo' ? 'selected' : ''}>⏰ Timer regressivo — 10:00 remaining, ajustável</option>
     </select>` +
    area(step.model === 'timer-regressivo' ? 'Texto acima do timer' : 'Texto da animação',
      step.text, 'data-k="text"') +
    (step.model === 'timer-regressivo'
      ? `<label>Timer regressivo — minutos (começa em ${String(Math.min(60, Math.max(1, Math.round(Number(step.countdownMin) || 10)))).padStart(2, '0')}:00)</label>
         <select data-k="countdownMin">
           ${Array.from({ length: 60 }, (_, k) => k + 1).map(min =>
             `<option value="${min}" ${Number(step.countdownMin || 10) === min ? 'selected' : ''}>${min} minuto${min > 1 ? 's' : ''} — ${String(min).padStart(2, '0')}:00 remaining</option>`).join('')}
         </select>
         <label>Quando o timer aparece, a conversa...</label>
         <select data-k="countdownAdvance">
           <option value="seguir" ${step.countdownAdvance !== 'aguardar' ? 'selected' : ''}>Segue na hora — o relógio fica contando no card (recomendado)</option>
           <option value="aguardar" ${step.countdownAdvance === 'aguardar' ? 'selected' : ''}>Segura nesta etapa até o timer zerar</option>
         </select>
         <div class="ok">⏰ Contagem regressiva grande no chat, verde com tempo de sobra, amarela na metade final e vermelha piscando no último minuto. No modo recomendado a conversa segue na hora e o relógio continua contando no card, sem travar o lead. Segurando até zerar, ele só avança no 00:00.</div>`
      : `<label>Timer — duração da animação (3 a 20 segundos)</label><select data-k="durationSec">
           ${Array.from({ length: 18 }, (_, k) => k + 3).map(seg =>
             `<option value="${seg}" ${Number(step.durationSec) === seg ? 'selected' : ''}>${seg} segundos</option>`).join('')}
         </select>
         <div class="ok">Animação pronta, sem subir vídeo: roda na prévia, no Testar e para o visitante, e ao concluir a conversa segue sozinha para a próxima etapa.</div>`);
  if (step.type === 'checkout') body =
    field('Produto', step.product, 'data-k="product"') +
    field('Preço (R$)', step.price, 'data-k="price" type="number" step="0.01" min="0"') +
    area('Order bumps (um por linha: Rótulo | descrição | preço)', (step.bumps || []).map(b => `${b.label} | ${b.desc} | ${b.price}`).join('\n'), 'data-k="bumpsText"') +
    field('Expira em (minutos)', step.expiresMin, 'data-k="expiresMin" type="number" min="1"') +
    '<div class="ok">O lead NÃO preenche nome, e-mail, CPF nem telefone: na tela dele só aparecem valor, QR code e Pix copia e cola. A gateway exige dados do pagador para criar a cobrança, então eles vão fixos daqui (ou gerados no servidor, se deixar em branco) e nunca são exibidos ao visitante.</div>' +
    field('Pagador fixo — nome (opcional)', step.payerName || '', 'data-k="payerName" placeholder="Em branco = gerado no servidor"') +
    field('Pagador fixo — e-mail (opcional)', step.payerEmail || '', 'data-k="payerEmail" type="email" placeholder="Em branco = gerado no servidor"') +
    field('Pagador fixo — CPF/CNPJ (opcional)', step.payerDocument || '', 'data-k="payerDocument" inputmode="numeric" placeholder="Em branco = gerado no servidor"') +
    field('Pagador fixo — telefone com DDD (opcional)', step.payerPhone || '', 'data-k="payerPhone" inputmode="tel" placeholder="Em branco = gerado no servidor"') +
    '<div class="ok">Pix real no gateway ativo das lojas (CloudPag principal). Total recalculado no servidor; a conversa só continua após confirmação do pagamento.</div>';
  return `<div class="step" data-i="${i}">
    <div class="stepHead"><b>${i + 1}. ${STEP_TYPES[step.type]}</b>
      <button data-act="up" title="Subir">↑</button><button data-act="down" title="Descer">↓</button>
      <button data-act="dup" title="Duplicar">⧉</button><button data-act="del" title="Excluir">🗑</button></div>
    ${body}${common}</div>`;
}

function renderTab() {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  const box = $('#tabContent');
  if (tab === 'flow') {
    box.innerHTML = flow.steps.map(stepEditor).join('') +
      `<button class="addStep" id="addStep">＋ Adicionar etapa</button>`;
    $('#addStep').onclick = () => {
      const dlg = $('#dlg');
      dlg.innerHTML = '<h3>Adicionar etapa</h3>' + Object.entries(STEP_TYPES)
        .map(([k, v]) => `<button data-type="${k}">${v}</button>`).join('');
      dlg.showModal();
      dlg.querySelectorAll('button').forEach(b => b.onclick = () => {
        flow.steps.push(newStep(b.dataset.type)); dlg.close(); renderTab(); preview();
      });
    };
    box.querySelectorAll('.albumThumb video').forEach(v => ligarLoop10s(v));
    box.querySelectorAll('.step').forEach(el => {
      const i = Number(el.dataset.i), step = flow.steps[i];
      el.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
        if (b.dataset.act === 'del') flow.steps.splice(i, 1);
        if (b.dataset.act === 'dup') {
          const copia = { ...JSON.parse(JSON.stringify(step)), id: uid() };
          (copia.items || []).forEach(item => {
            item.id = uid();
            if (item.pending) { delete item.pending; delete item.localId; delete item.fileName; item.url = ''; }
          });
          flow.steps.splice(i + 1, 0, copia);
        }
        if (b.dataset.act === 'up' && i > 0) [flow.steps[i - 1], flow.steps[i]] = [flow.steps[i], flow.steps[i - 1]];
        if (b.dataset.act === 'down' && i < flow.steps.length - 1) [flow.steps[i + 1], flow.steps[i]] = [flow.steps[i], flow.steps[i + 1]];
        renderTab(); preview();
      });
      el.querySelectorAll('[data-k]').forEach(input => {
        input.oninput = () => {
          const k = input.dataset.k;
          let v = input.type === 'checkbox' ? input.checked : input.value;
          if (['waitSec','typingSec','blur','blurPhoto','blurVideo','rating','durationSec','countdownMin','price','expiresMin'].includes(k)) v = Number(v);
          /* trocar o modelo de animação troca também o texto padrão,
             se ele ainda não escreveu um texto próprio */
          if (k === 'model' && step.type === 'animation') {
            const padroes = {
              'barra-desbloqueio': 'Desbloqueando...', 'circulo-desbloqueio': 'Desbloqueando...',
              'verificacao': 'Verificando...', 'sucesso': 'Concluindo...',
              'sirene': '🚨 Atenção!', 'radar': 'Localizando...',
              'timer-regressivo': '⏰ Tempo restante',
            };
            if (Object.values(padroes).includes(step.text) || !step.text)
              step.text = padroes[v] || step.text;
            step.countdownMin = Math.min(60, Math.max(1, Math.round(Number(step.countdownMin) || 10)));
            if (!['seguir', 'aguardar'].includes(step.countdownAdvance))
              step.countdownAdvance = 'seguir';
          }
          if (k === 'itemsText') {
            const antigos = new Map((step.items || []).map(x => [x.url, x]));
            step.items = v.split('\n').map(s => s.trim()).filter(Boolean)
              .map(url => antigos.get(url) ||
                ({ url, kind: /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url) ? 'video' : 'image' }));
          }
          else if (k === 'optionsText') step.options = v.split('\n').filter(Boolean).map(line => {
            const [label, ...rest] = line.split('|'); return { label: label.trim(), reply: rest.join('|').trim() }; });
          else if (k === 'bumpsText') step.bumps = v.split('\n').filter(Boolean).slice(0, 2).map(line => {
            const [label, desc, price] = line.split('|').map(s => (s || '').trim());
            return { label, desc, price: Number(String(price).replace(',', '.')) || 0 }; });
          else step[k] = v;
          markUnsaved();
          /* desfoque: corrigir o borrado na prévia ao mexer no
             controle, sem esperar soltar, salvar ou reabrir */
          if (['blur', 'blurPhoto', 'blurVideo'].includes(k)) {
            const rotulo = input.previousElementSibling?.querySelector('b');
            if (rotulo) rotulo.textContent = `${v}px`;
            clearTimeout(el._blurTimer);
            el._blurTimer = setTimeout(preview, 350);
          }
        };
        input.onchange = () => { renderTab(); preview(); };
      });
      el.querySelectorAll('[data-remove-item]').forEach(b => b.onclick = () => {
        step.items.splice(Number(b.dataset.removeItem), 1);
        markUnsaved(); renderTab(); preview();
      });

      /* ----- depoimentos: um card por mídia, legenda antes do envio ----- */
      const statusDoCard = j => box.querySelector(
        `.step[data-i="${i}"] [data-t-status="${j}"]`);
      const selecionarDepoimentos = (files, substituir = null) => {
        const aceitos = files.filter(f =>
          f.type.startsWith('image/') || f.type.startsWith('video/'));
        if (!aceitos.length) {
          const status = el.querySelector('[data-upload-status="testimonial"]');
          if (status) status.textContent = '⚠️ Envie foto (JPG, PNG, WebP, GIF) ou vídeo (MP4, WebM, MOV).';
          return;
        }
        const items = ensureTestimonialItems(step);
        const unicoVazio = substituir === null && items.length === 1 &&
          !items[0].url && !items[0].pending && !items[0].caption &&
          !items[0].author && !items[0].city;
        const criados = [];
        aceitos.forEach((file, ordem) => {
          const localId = uid();
          const novo = {
            id: uid(), kind: file.type.startsWith('video/') ? 'video' : 'image',
            url: '', caption: '', author: '', city: '', rating: 5,
            pending: true, localId, fileName: file.name,
          };
          depoimentosPendentes.set(localId, { file, previewUrl: URL.createObjectURL(file) });
          if (ordem === 0 && substituir !== null && items[substituir]) {
            const antigo = items[substituir];
            if (antigo.pending) {
              const pendente = depoimentosPendentes.get(antigo.localId);
              if (pendente) URL.revokeObjectURL(pendente.previewUrl);
              depoimentosPendentes.delete(antigo.localId);
            }
            /* trocar a mídia não apaga a legenda já escrita */
            Object.assign(novo, { id: antigo.id, caption: antigo.caption,
              author: antigo.author, city: antigo.city, rating: antigo.rating });
            items[substituir] = novo;
          } else if (ordem === 0 && unicoVazio) items[0] = novo;
          else items.push(novo);
          criados.push(novo);
        });
        syncTestimonialLegacy(step);
        markUnsaved(); renderTab(); preview();
        /* versão borrada nasce do arquivo local, ainda sem subir nada */
        if (step.blur > 0) criados.forEach(async item => {
          const pendente = depoimentosPendentes.get(item.localId);
          if (!pendente) return;
          try {
            item.blurred = await derivadaDoArquivo(pendente.file, step.blur);
            item.blurredFor = `pending:${item.localId}|${item.kind}|${step.blur}`;
            delete item.blurredError;
            syncTestimonialLegacy(step); preview();
            const j = ensureTestimonialItems(step).indexOf(item);
            const cardEl = box.querySelector(`.step[data-i="${i}"] [data-t-card="${j}"] .testimonialPreview`);
            if (cardEl && item.blurred)
              cardEl.innerHTML = `<img class="borrada" style="filter:blur(${((step.blur || 0) * 0.28).toFixed(1)}px) saturate(.92)" src="${esc(item.blurred)}" alt=""><span class="thumbLock">🔒</span>`;
          } catch (e) { item.blurredError = e.message; }
        });
      };
      const enviarDepoimentosPendentes = async botaoEnviar => {
        const items = ensureTestimonialItems(step);
        const fila = items.filter(item => item.pending);
        if (!fila.length) return;
        if (botaoEnviar) { botaoEnviar.disabled = true; botaoEnviar.textContent = 'Enviando depoimentos...'; }
        let enviados = 0, original = 0, final = 0;
        const falhas = [];
        for (const item of fila) {
          const pendente = depoimentosPendentes.get(item.localId);
          const j = items.indexOf(item);
          const avisar = msg => { const st = statusDoCard(j); if (st) st.textContent = msg; };
          if (!pendente) { falhas.push(`depoimento ${j + 1}: selecione o arquivo de novo`); continue; }
          try {
            const blur = step.blur || 0;
            let blurred = item.blurred || '';
            if (blur > 0 && item.blurredFor !== `pending:${item.localId}|${item.kind}|${blur}`) {
              avisar('gerando a versão borrada...');
              blurred = await derivadaDoArquivo(pendente.file, blur).catch(() => '');
            }
            const enviado = await enviarMidia(pendente.file, avisar);
            const kind = enviado.kind || item.kind;
            let blurredVideoUrl = '';
            if (kind === 'video' && blur > 0) {
              avisar('gerando vídeo borrado...');
              const localUrl = URL.createObjectURL(pendente.file);
              try {
                blurredVideoUrl = await gerarVideoBorrado(localUrl, blur, avisar);
              } catch { blurredVideoUrl = ''; }
              finally { URL.revokeObjectURL(localUrl); }
            }
            /* legenda/nome/cidade/estrelas escritos no card ficam intactos */
            item.url = enviado.url; item.kind = kind;
            delete item.pending; delete item.fileName;
            if (blurred) {
              item.blurred = blurred;
              item.blurredFor = `${enviado.url}|${kind}|${blur}`;
              delete item.blurredError;
            } else { delete item.blurred; delete item.blurredFor; }
            if (blurredVideoUrl) {
              item.blurredVideoUrl = blurredVideoUrl;
              item.blurredVideoFor = `${enviado.url}|${kind}|${blur}`;
            } else { delete item.blurredVideoUrl; delete item.blurredVideoFor; }
            URL.revokeObjectURL(pendente.previewUrl);
            depoimentosPendentes.delete(item.localId);
            delete item.localId;
            enviados++; original += enviado.originalSize; final += enviado.size;
            syncTestimonialLegacy(step); markUnsaved(); preview();
            avisar('✓ enviado e guardado no Supabase');
          } catch (err) {
            falhas.push(`depoimento ${j + 1}: ${err.message}`);
            avisar('⚠️ ' + err.message);
          }
        }
        renderTab(); preview();
        const status = box.querySelector(`.step[data-i="${i}"] [data-upload-status="testimonial"]`);
        if (status) status.textContent =
          (enviados ? `✓ ${enviados} depoimento(s) enviado(s) (${fmtTamanho(original)} → ${fmtTamanho(final)}), cada um com sua legenda. Salve o projeto para valer no link do visitante.` : '') +
          (falhas.length ? ` ⚠️ Não enviado(s): ${falhas.join('; ')}` : '');
      };
      if (step.type === 'testimonial') {
        el.querySelectorAll('[data-tk]').forEach(input => {
          input.oninput = () => {
            const items = ensureTestimonialItems(step);
            const item = items[Number(input.dataset.tI)];
            if (!item) return;
            const k = input.dataset.tk;
            if (k === 'url' && item.pending && input.value.trim()) {
              const pendente = depoimentosPendentes.get(item.localId);
              if (pendente) URL.revokeObjectURL(pendente.previewUrl);
              depoimentosPendentes.delete(item.localId);
              delete item.pending; delete item.localId; delete item.fileName;
              delete item.blurred; delete item.blurredFor;
              delete item.blurredVideoUrl; delete item.blurredVideoFor;
            }
            item[k] = k === 'rating' ? Number(input.value) : input.value;
            if (k === 'url')
              item.kind = /\.(mp4|webm|mov|m4v)(\?|$)/i.test(item.url) ? 'video' : 'image';
            syncTestimonialLegacy(step); markUnsaved();
            clearTimeout(el._testimonialTimer);
            el._testimonialTimer = setTimeout(preview, 450);
          };
          /* sem renderTab ao sair do campo: trocar o DOM aqui
             engoliria o clique seguinte em "Enviar depoimentos" */
          input.onchange = () => { if (input.dataset.tk === 'kind') renderTab(); preview(); };
        });
        el.querySelectorAll('[data-t-act]').forEach(b => b.onclick = () => {
          const items = ensureTestimonialItems(step);
          const j = Number(b.dataset.tI);
          if (b.dataset.tAct === 'del') {
            const [removido] = items.splice(j, 1);
            if (removido?.pending) {
              const pendente = depoimentosPendentes.get(removido.localId);
              if (pendente) URL.revokeObjectURL(pendente.previewUrl);
              depoimentosPendentes.delete(removido.localId);
            }
            if (!items.length) items.push({ id: uid(), kind: 'image', url: '',
              caption: '', author: '', city: '', rating: 5 });
          }
          if (b.dataset.tAct === 'up' && j > 0) [items[j - 1], items[j]] = [items[j], items[j - 1]];
          if (b.dataset.tAct === 'down' && j < items.length - 1)
            [items[j + 1], items[j]] = [items[j], items[j + 1]];
          syncTestimonialLegacy(step); markUnsaved(); renderTab(); preview();
        });
        const btnAdd = el.querySelector('[data-t-add]');
        if (btnAdd) btnAdd.onclick = () => {
          ensureTestimonialItems(step).push({ id: uid(), kind: 'image', url: '',
            caption: '', author: '', city: '', rating: 5 });
          syncTestimonialLegacy(step); markUnsaved(); renderTab(); preview();
        };
        const btnSend = el.querySelector('[data-t-send]');
        if (btnSend) btnSend.onclick = () => enviarDepoimentosPendentes(btnSend);
        el.querySelectorAll('[data-t-upload]').forEach(botao => {
          const j = Number(botao.dataset.tUpload);
          const input = el.querySelector(`[data-t-file="${j}"]`);
          botao.onclick = () => input.click();
          input.onchange = () => {
            selecionarDepoimentos([...input.files], j);
            input.value = '';
          };
        });
        el.querySelectorAll('.testimonialPreview video').forEach(v => ligarLoop10s(v));
      }
      /* envio de foto/vídeo do computador (botão ou arrastar) */
      const processarArquivos = async (chave, files) => {
        /* depoimento: selecionar só monta os cards com legenda;
           subir para o Supabase é no botão "Enviar depoimentos" */
        if (step.type === 'testimonial') { selecionarDepoimentos(files); return; }
        const status = el.querySelector(`[data-upload-status="${chave}"]`);
        const botao = el.querySelector(`[data-upload="${chave}"]`);
        if (!files.length || !status) return;
        if (botao) botao.disabled = true;
        const enviados = [];
        let virouAlbum = false;
        /* várias fotos numa etapa Foto: vira álbum já na seleção,
           agrupado de 2 em 2 no corpo do chat (grade do álbum) */
        if (step.type === 'photo' && files.length > 1) {
          const blur = step.blur || 0;
          delete step.url; delete step.blur; delete step.blurred; delete step.blurredFor;
          step.type = 'album'; step.items = step.items || [];
          step.blurPhoto = blur; step.blurVideo = step.blurVideo || blur;
          virouAlbum = true;
        }
        const blurDoArquivo = file => {
          const kind = file.type.startsWith('video/') ? 'video' : 'image';
          if (step.type === 'album')
            return kind === 'video' ? step.blurVideo || 0 : step.blurPhoto || 0;
          return step.blur || 0;
        };
        try {
          for (let j = 0; j < files.length; j++) {
            const file = files[j];
            const prefixo = files.length > 1 ? `${j + 1} de ${files.length}: ` : '';
            const blur = blurDoArquivo(file);
            /* 1) versão borrada nasce do arquivo local, já na seleção */
            let blurred = '';
            if (blur > 0) {
              status.textContent = prefixo + 'gerando a versão borrada...';
              blurred = await derivadaDoArquivo(file, blur).catch(() => '');
            }
            /* 2) envia e guarda o original reduzido */
            const enviado = await enviarMidia(file,
              msg => { status.textContent = prefixo + msg; });
            enviados.push(enviado);
            /* 3) entra na etapa já com a derivada e a prévia atualiza
               na hora, arquivo a arquivo, sem esperar salvar */
            const kind = enviado.kind || (file.type.startsWith('video/') ? 'video' : 'image');
            /* vídeo protegido: derivada em movimento do arquivo local,
               para rodar borrado em loop no chat (não só a capa) */
            let blurredVideoUrl = '';
            if (kind === 'video' && blur > 0) {
              status.textContent = prefixo + 'gerando vídeo borrado...';
              const localUrl = URL.createObjectURL(file);
              try {
                blurredVideoUrl = await gerarVideoBorrado(localUrl, blur,
                  msg => { status.textContent = prefixo + msg; });
              } catch { blurredVideoUrl = ''; }
              finally { URL.revokeObjectURL(localUrl); }
            }
            const comDerivada = holder => {
              if (!blurred) { delete holder.blurred; delete holder.blurredFor; }
              if (blurred) {
                holder.blurred = blurred;
                holder.blurredFor = `${enviado.url}|${kind}|${blur}`;
                delete holder.blurredError;
              }
              if (blurredVideoUrl) {
                holder.blurredVideoUrl = blurredVideoUrl;
                holder.blurredVideoFor = `${enviado.url}|${kind}|${blur}`;
              } else { delete holder.blurredVideoUrl; delete holder.blurredVideoFor; }
              return holder;
            };
            if (step.type === 'photo') { step.url = enviado.url; step.kind = kind; comDerivada(step); }
            else if (step.type === 'testimonial')
              { step.url = enviado.url; step.kind = kind; comDerivada(step); }
            else if (step.type === 'album') {
              step.items = step.items || [];
              step.items.push(comDerivada({ url: enviado.url, kind }));
            }
            markUnsaved();
            preview();
            status.textContent = prefixo + (blur > 0
              ? (blurred ? '✓ já aparece borrada na prévia' : '⚠️ enviada, mas a versão borrada falhou agora')
              : '✓ enviada');
          }
          renderTab(); preview();
          const novoStatus = box.querySelector(
            `.step[data-i="${i}"] [data-upload-status]`);
          const totalOriginal = enviados.reduce((s, e) => s + e.originalSize, 0);
          const totalFinal = enviados.reduce((s, e) => s + e.size, 0);
          const semDerivada = derivadasFaltando();
          if (novoStatus && enviados.length) novoStatus.textContent =
            `✓ ${enviados.length} arquivo(s) enviado(s) e guardado(s) (${fmtTamanho(totalOriginal)} → ${fmtTamanho(totalFinal)})` +
            `${virouAlbum ? ', agrupados de 2 em 2 no chat' : ''}` +
            `${semDerivada ? ` — ⚠️ ${semDerivada} mídia(s) protegida(s) ainda sem versão borrada` : ', já borrado(s) na prévia'}. ` +
            'Salve o projeto para valer no link do visitante.';
        } catch (err) {
          /* o que já entrou fica; prévia reflete o estado real */
          if (enviados.length) { markUnsaved(); renderTab(); preview(); }
          const alvo = box.querySelector(`.step[data-i="${i}"] [data-upload-status]`) || status;
          alvo.textContent = '⚠️ ' + err.message +
            (enviados.length ? ` (${enviados.length} arquivo(s) já entraram na etapa)` : '');
          if (botao) botao.disabled = false;
        }
      };
      el.querySelectorAll('[data-upload]').forEach(botao => {
        const chave = botao.dataset.upload;
        const input = el.querySelector(`[data-upload-file="${chave}"]`);
        botao.onclick = () => input.click();
        input.onchange = () => { processarArquivos(chave, [...input.files]); input.value = ''; };
      });
      el.ondragover = e => {
        if (e.dataTransfer?.types?.includes('Files') && el.querySelector('[data-upload]')) {
          e.preventDefault(); el.classList.add('dragging');
        }
      };
      el.ondragleave = () => el.classList.remove('dragging');
      el.ondrop = e => {
        const botao = el.querySelector('[data-upload]');
        if (!botao) return;
        e.preventDefault(); el.classList.remove('dragging');
        const chave = botao.dataset.upload;
        let files = [...(e.dataTransfer?.files || [])];
        if (chave === 'photo') files = files.filter(f => f.type.startsWith('image/'));
        processarArquivos(chave, files);
      };
    });
  }
  if (tab === 'look') {
    const a = flow.appearance;
    const temas = [['glass','Vidro transparente (glass)'],['light','Claro'],['dark','Escuro'],['auto','Automático (segue o aparelho)']];
    const papel = a.wallpaper === 'none' ? 'none' : 'whatsapp';
    box.innerHTML = `<label>Tema da conversa</label><select id="theme" data-look>
        ${temas.map(([v, rotulo]) => `<option value="${v}" ${a.theme === v ? 'selected' : ''}>${rotulo}</option>`).join('')}</select>
      <label>Papel de parede do chat</label><select id="wallpaper" data-look>
        <option value="whatsapp" ${papel === 'whatsapp' ? 'selected' : ''}>Verde estilo WhatsApp (padrão)</option>
        <option value="none" ${papel === 'none' ? 'selected' : ''}>Sem papel de parede (só a cor de fundo)</option></select>
      <div class="row">
        <div>${field('Fundo', a.bg, 'id="bg" type="color" data-look')}</div>
        <div>${field('Balão do bot', a.bubbleBot, 'id="bubbleBot" type="color" data-look')}</div>
        <div>${field('Balão do lead', a.bubbleUser, 'id="bubbleUser" type="color" data-look')}</div>
        <div>${field('Botões', a.button, 'id="button" type="color" data-look')}</div>
      </div><p class="small">Tema e cores valem para a prévia, o Testar e a conversa do visitante. No vidro transparente, as cores viram o tom do vidro.</p>
      <label>Foto de perfil do chat</label>
      <div class="row">
        <div class="avatar avatarPreview noflex" id="avatarPreview"></div>
        <div>
          <button type="button" id="btnAvatarUpload">📷 Enviar foto</button>
          <button type="button" id="btnAvatarRemove">Remover foto</button>
          <input type="file" id="avatarFile" accept="image/*" hidden>
        </div>
      </div>
      ${field('...ou cole o link da foto (https)', /^data:/.test(flow.avatarUrl || '') ? '' : flow.avatarUrl,
        'id="avatarUrlInput" placeholder="https://..."')}
      <p class="small">A foto aparece na prévia na hora. Salve o projeto para valer no link do visitante.</p>`;
    box.querySelectorAll('[data-look]').forEach(el => el.oninput = () => {
      flow.appearance[el.id] = el.value; markUnsaved(); applyAppearance($('#phone'), flow.appearance);
    });
    const pintarAvatar = () => {
      $('#avatarPreview').style.backgroundImage = flow.avatarUrl
        ? `url("${flow.avatarUrl.replaceAll('"', '%22')}")` : '';
      syncHead();
    };
    pintarAvatar();
    $('#btnAvatarUpload').onclick = () => $('#avatarFile').click();
    $('#avatarFile').onchange = async e => {
      const file = e.target.files[0]; e.target.value = '';
      if (!file) return;
      try {
        flow.avatarUrl = await processarFotoPerfil(file);
        $('#avatarUrlInput').value = '';
        markUnsaved(); pintarAvatar();
      } catch { alert('Não consegui ler essa foto. Tente uma imagem JPG ou PNG.'); }
    };
    $('#btnAvatarRemove').onclick = () => {
      flow.avatarUrl = ''; $('#avatarUrlInput').value = '';
      markUnsaved(); pintarAvatar();
    };
    $('#avatarUrlInput').oninput = e => {
      flow.avatarUrl = e.target.value.trim(); markUnsaved(); pintarAvatar();
    };
  }
  if (tab === 'settings') {
    box.innerHTML =
      field('Nome do projeto', flow.projectName, 'id="projectName"') +
      field('Endereço do projeto (link /f/...)', slug, 'id="slugInput" placeholder="meu-produto"') +
      `<label><input type="checkbox" id="publishedInput" ${published ? 'checked' : ''} style="width:auto">
        Publicado (link do visitante funciona)</label>` +
      (slug ? `<p class="small">Link do visitante: <b>${location.origin}/f/${esc(slug)}</b></p>` : '') +
      field('Nome do chatbot', flow.botName, 'id="botNameInput"') +
      '<p class="small">Foto de perfil: aba <b>Aparência</b> (enviar foto ou colar link).</p>' +
      area('Boas-vindas (cada linha vira um balão)', flow.welcome, 'id="welcome"') +
      area('Resposta padrão ao visitante', flow.defaultReply, 'id="defaultReply"');
    box.querySelectorAll('input,textarea').forEach(el => el.oninput = () => {
      if (el.id === 'slugInput') slug = el.value.trim().toLowerCase();
      else if (el.id === 'publishedInput') published = el.checked;
      else flow[el.id === 'botNameInput' ? 'botName' : el.id] = el.value;
      markUnsaved(); syncHead();
    });
    box.querySelectorAll('input,textarea').forEach(el => el.onchange = () => { renderTab(); preview(); });
  }
  if (tab === 'events') renderFunnel(box);
}

async function renderFunnel(box) {
  if (!slug) { box.innerHTML = '<p class="small">Salve o projeto para ver o funil.</p>'; return; }
  box.innerHTML = '<p class="small">Carregando funil...</p>';
  try {
    const f = await rpc('balao_funnel', { p_hash: adminHash, p_slug: slug, p_is_test: funnelTest });
    const rotulo = r => {
      const i = flow.steps.findIndex(s => s.id === r.step_id);
      return i >= 0 ? `${i + 1}. ${STEP_TYPES[r.step_type] || r.step_type}` : (r.step_type || '—');
    };
    box.innerHTML = `
      <div class="row between"><b>${f.sessions} sessões ${funnelTest ? '(teste)' : '(visitantes reais)'}</b>
        <button id="funnelToggle" class="noflex">${funnelTest ? 'Ver visitantes reais' : 'Ver testes'}</button></div>
      <table class="funnelTable"><tr><th>Evento</th><th>Etapa</th><th>Total</th><th>Sessões</th></tr>
      ${f.rows.map(r => `<tr><td>${esc(r.type)}</td><td>${esc(rotulo(r))}</td><td>${r.total}</td><td>${r.sessions}</td></tr>`).join('')}
      </table>
      <h3>Pedidos recentes</h3>
      ${f.orders.length ? f.orders.map(o => `<div class="eventRow"><b>${esc(o.code)}</b> ${brl(o.total_cents / 100)} ·
        ${esc(o.status)}${o.gateway ? ' · ' + esc(o.gateway) : ''} <span>${new Date(o.created_at).toLocaleString('pt-BR')}</span></div>`).join('')
        : '<p class="small">Nenhum pedido ainda.</p>'}`;
    $('#funnelToggle').onclick = () => { funnelTest = !funnelTest; renderFunnel(box); };
  } catch (e) { box.innerHTML = `<p class="small">Erro: ${esc(e.message)}</p>`; }
}

/* ---------- prévia e teste ---------- */
function markUnsaved() { $('#projectLabel').textContent = `${flow.projectName} · alterações não salvas`; }
function syncHead() {
  $('#projectLabel').textContent = `${flow.projectName}${slug ? ' · /f/' + slug : ''} · ${published ? 'publicado' : 'rascunho'}`;
  $('#botName').textContent = flow.botName;
  $('#avatar').style.backgroundImage = flow.avatarUrl
    ? `url("${flow.avatarUrl.replaceAll('"', '%22')}")` : '';
}
const previewConv = createConversation({
  feedEl: $('#feed'), statusEl: $('#status'), realCheckout: false,
  speed: () => Number($('#speed').value || 1),
});
wireComposer($('#composer'), previewConv, $('#feed'));
async function preview() {
  syncHead();
  applyAppearance($('#phone'), flow.appearance);
  await ensureDerivatives().catch(() => {});
  /* nunca falhar em silêncio: se a versão borrada não gerou, avisa */
  const faltam = derivadasFaltando();
  const aviso = $('#previewWarn');
  if (aviso) {
    aviso.hidden = !faltam;
    aviso.textContent = faltam
      ? `⚠️ Não consegui gerar a versão borrada de ${faltam} mídia(s) protegida(s) agora — na prévia ela aparece borrada, mas salve de novo para valer no link do visitante. Toque em ↻ Repetir para tentar de novo.`
      : '';
  }
  previewConv.run(visitorFlow());
}
$('#btnReplay').onclick = preview;
$('#speed').onchange = preview;
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { tab = b.dataset.tab; renderTab(); });
/* fechar a ampliação (X, fora, Esc, fim do vídeo): ligado em conversa.js */
ligarLightbox();

let testConv = null;
$('#btnTest').onclick = async () => {
  if (!slug) return alert('Defina o endereço e salve o projeto antes de testar com Pix real.');
  await ensureDerivatives().catch(() => {});
  const host = $('#phoneTest');
  host.innerHTML = $('#phone').innerHTML;
  $('#testMode').hidden = false;
  applyAppearance(host, flow.appearance);
  const sessionId = 'teste-' + crypto.randomUUID();
  const logEvent = (type, step, detail) => rpc('balao_log_event', {
    p_slug: slug, p_session: sessionId, p_is_test: true, p_type: type,
    p_step_id: step?.id || null, p_step_type: step?.type || null, p_detail: detail || null,
  }).catch(() => {});
  testConv = createConversation({
    feedEl: host.querySelector('.feed'), statusEl: host.querySelector('.status'),
    logEvent, realCheckout: true, slug, sessionId, adminHash,
  });
  wireComposer(host.querySelector('form'), testConv, host.querySelector('.feed'));
  testConv.run(visitorFlow());
};
$('#btnExitTest').onclick = () => { $('#testMode').hidden = true; testConv?.stop(); preview(); };
