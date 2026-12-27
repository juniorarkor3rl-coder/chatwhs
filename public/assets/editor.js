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

/* ---------- desfoque protegido (derivada no servidor) ---------- */
async function ensureDerivatives() {
  const jobs = [];
  const pedir = (holder, url, blur) => {
    const chave = `${url}|${blur}`;
    if (blur > 0 && url && holder.blurredFor !== chave) {
      jobs.push(edgeFn('balao-media-blur', { hash: adminHash, url, blur }).then(({ ok, data }) => {
        if (ok && data?.dataUrl) { holder.blurred = data.dataUrl; holder.blurredFor = chave; }
        else { holder.blurred = ''; holder.blurredFor = chave; }
      }));
    }
  };
  for (const step of flow.steps) {
    if (step.type === 'photo' || (step.type === 'testimonial' && step.kind === 'image'))
      pedir(step, step.url, step.blur || 0);
    if (step.type === 'album') for (const item of step.items || [])
      if (item.kind === 'image') pedir(item, item.url, step.blurPhoto || 0);
  }
  await Promise.all(jobs);
}
/* Cópia da prévia: igual ao que o lead recebe (sem originais borrados) */
function visitorFlow() {
  const copy = JSON.parse(JSON.stringify(flow));
  for (const step of copy.steps) {
    if ((step.type === 'photo' || step.type === 'testimonial') && step.blur > 0) step.url = step.blurred || '';
    if (step.type === 'album') for (const item of step.items || []) {
      const blur = item.kind === 'image' ? step.blurPhoto : step.blurVideo;
      if (blur > 0) item.url = item.blurred || '';
    }
    delete step.blurred; delete step.blurredFor;
    (step.items || []).forEach(i => { delete i.blurred; delete i.blurredFor; });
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
    field('Link da foto (https)', step.url, 'data-k="url"') +
    `<label>Desfoque protegido: <b>${step.blur || 0}px</b></label>
     <input type="range" min="0" max="30" data-k="blur" value="${step.blur || 0}">
     ${step.blur > 0 ? '<div class="ok">🔒 Protegida: ao salvar, o servidor gera a versão borrada; o lead nunca recebe o original.</div>' : ''}`;
  if (step.type === 'album') body =
    area('Mídias (uma por linha; vídeo termina em .mp4)', (step.items || []).map(x => x.url).join('\n'), 'data-k="itemsText"') +
    `<label>Desfoque das fotos: <b>${step.blurPhoto || 0}px</b></label>
     <input type="range" min="0" max="30" data-k="blurPhoto" value="${step.blurPhoto || 0}">
     <label>Desfoque dos vídeos: <b>${step.blurVideo || 0}px</b></label>
     <input type="range" min="0" max="30" data-k="blurVideo" value="${step.blurVideo || 0}">
     ${(step.blurPhoto > 0 || step.blurVideo > 0) ? '<div class="ok">🔒 Protegido: foto borrada gerada no servidor; vídeo borrado vira capa protegida, sem reproduzir.</div>' : ''}`;
  if (step.type === 'testimonial') body =
    `<label>Tipo de mídia</label><select data-k="kind">
       <option value="image" ${step.kind === 'image' ? 'selected' : ''}>Foto</option>
       <option value="video" ${step.kind === 'video' ? 'selected' : ''}>Vídeo</option></select>` +
    field('Link da foto/vídeo (https)', step.url, 'data-k="url"') +
    area('Legenda (fala do cliente)', step.caption, 'data-k="caption"') +
    `<div class="row"><div>${field('Nome', step.author, 'data-k="author"')}</div>
     <div>${field('Cidade', step.city, 'data-k="city"')}</div>
     <div>${field('Estrelas (0–5)', step.rating, 'data-k="rating" type="number" min="0" max="5"')}</div></div>
     <label>Desfoque protegido: <b>${step.blur || 0}px</b></label>
     <input type="range" min="0" max="30" data-k="blur" value="${step.blur || 0}">`;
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
    `<label>Duração da animação</label><select data-k="durationSec">
       ${Array.from({ length: 16 }, (_, k) => k + 5).map(s =>
         `<option value="${s}" ${Number(step.durationSec) === s ? 'selected' : ''}>${s} segundos</option>`).join('')}
     </select>
     <div class="ok">A barra enche na tela do visitante e, ao chegar em 100%, a conversa segue sozinha para a próxima etapa.</div>`;
  if (step.type === 'checkout') body =
    field('Produto', step.product, 'data-k="product"') +
    field('Preço (R$)', step.price, 'data-k="price" type="number" step="0.01" min="0"') +
    area('Order bumps (um por linha: Rótulo | descrição | preço)', (step.bumps || []).map(b => `${b.label} | ${b.desc} | ${b.price}`).join('\n'), 'data-k="bumpsText"') +
    field('Expira em (minutos)', step.expiresMin, 'data-k="expiresMin" type="number" min="1"') +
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
    box.querySelectorAll('.step').forEach(el => {
      const i = Number(el.dataset.i), step = flow.steps[i];
      el.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
        if (b.dataset.act === 'del') flow.steps.splice(i, 1);
        if (b.dataset.act === 'dup') flow.steps.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(step)), id: uid() });
        if (b.dataset.act === 'up' && i > 0) [flow.steps[i - 1], flow.steps[i]] = [flow.steps[i], flow.steps[i - 1]];
        if (b.dataset.act === 'down' && i < flow.steps.length - 1) [flow.steps[i + 1], flow.steps[i]] = [flow.steps[i], flow.steps[i + 1]];
        renderTab(); preview();
      });
      el.querySelectorAll('[data-k]').forEach(input => {
        input.oninput = () => {
          const k = input.dataset.k;
          let v = input.type === 'checkbox' ? input.checked : input.value;
          if (['waitSec','typingSec','blur','blurPhoto','blurVideo','rating','durationSec','price','expiresMin'].includes(k)) v = Number(v);
          if (k === 'itemsText') step.items = v.split('\n').map(s => s.trim()).filter(Boolean)
            .map(url => ({ url, kind: /\.mp4(\?|$)/i.test(url) ? 'video' : 'image' }));
          else if (k === 'optionsText') step.options = v.split('\n').filter(Boolean).map(line => {
            const [label, ...rest] = line.split('|'); return { label: label.trim(), reply: rest.join('|').trim() }; });
          else if (k === 'bumpsText') step.bumps = v.split('\n').filter(Boolean).slice(0, 2).map(line => {
            const [label, desc, price] = line.split('|').map(s => (s || '').trim());
            return { label, desc, price: Number(String(price).replace(',', '.')) || 0 }; });
          else step[k] = v;
          markUnsaved();
        };
        input.onchange = () => { renderTab(); preview(); };
      });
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
  previewConv.run(visitorFlow());
}
$('#btnReplay').onclick = preview;
$('#speed').onchange = preview;
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { tab = b.dataset.tab; renderTab(); });
$('#lightboxClose').onclick = () => { $('#lightbox').hidden = true; $('#lightboxBody').innerHTML = ''; };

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
