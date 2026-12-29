'use strict';
/* Balão — reprodução da conversa (visitante, prévia e teste do editor).
   Checkout real: pedido criado por RPC (total recalculado no servidor),
   cobrança pela Edge Function, liberação só com pagamento confirmado
   no servidor. Botão "já paguei" apenas consulta, nunca libera. */

/* ---------- ampliação (lightbox): fechar fácil ----------
   X grande e fixo no canto (fácil de tocar no celular), tocar fora
   da mídia e Esc também fecham. Vídeo ampliado fecha sozinho ao
   terminar a reprodução. Vale para visitante, prévia e Testar,
   mídia limpa e borrada — todos usam este mesmo motor. */
function fecharLightbox() {
  const lb = document.querySelector('#lightbox');
  if (!lb || lb.hidden) return;
  lb.querySelectorAll('video').forEach(v => { try { v.pause(); } catch {} });
  /* volta o loop de 10s dos vídeos do chat, pausado na ampliação */
  document.querySelectorAll('video[data-loop10]').forEach(v => {
    if (v.isConnected) v.play().catch(() => {});
  });
  lb.hidden = true;
  const body = lb.querySelector('#lightboxBody');
  if (body) body.innerHTML = '';
  const note = lb.querySelector('#lightboxNote');
  if (note) note.textContent = '';
}
function ligarLightbox() {
  const lb = document.querySelector('#lightbox');
  if (!lb || lb.dataset.ligado) return;
  lb.dataset.ligado = '1';
  const btn = lb.querySelector('#lightboxClose');
  if (btn) btn.onclick = fecharLightbox;
  /* tocar fora da mídia (no fundo escuro) fecha */
  lb.addEventListener('click', e => { if (e.target === lb) fecharLightbox(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !lb.hidden) fecharLightbox();
  });
}

/* ---------- vídeo no chat: loop de 10 segundos ----------
   Quando o vídeo (limpo) aparece na conversa, toca os primeiros
   10 segundos e volta ao início, repetindo, sem travar o fluxo.
   Vídeo mais curto que 10s repete inteiro. Toca mudo (autoplay
   com som é bloqueado pelo navegador); tocando nele, amplia com
   som e controles — e a ampliação continua fechando ao terminar
   a reprodução completa, comportamento separado deste loop.
   Vídeo borrado/protegido entra com a DERIVADA borrada em movimento
   (protectedVideo): toca borrado em loop, sem o original ir ao lead.
   Sem derivada em movimento, cai para a capa borrada parada. */
function ligarLoop10s(video) {
  if (!video || video.dataset.loop10) return;
  video.dataset.loop10 = '1';
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true; /* mais curto que 10s: repete inteiro */
  video.playsInline = true;
  video.autoplay = true;
  video.preload = 'auto';
  const tocar = () => { if (video.isConnected) video.play().catch(() => {}); };
  const voltar = () => {
    if (video.currentTime >= 10) {
      try { video.currentTime = 0; } catch {}
      tocar();
    }
  };
  video.addEventListener('timeupdate', voltar);
  video.addEventListener('loadedmetadata', tocar);
  video.addEventListener('canplay', tocar);
  video.addEventListener('canplaythrough', tocar);
  /* Vigia do loop (28/12): a versão anterior pausava o vídeo quando
     menos de 25% dele aparecia na tela — na prévia, com álbum grande
     e botões abaixo, ele nascia pausado e nunca retomava ("o vídeo
     ainda continua parado"). Agora nada pausa por visibilidade: o
     vigia retoma sozinho se o navegador segurar o autoplay, e só
     respeita a ampliação aberta e a aba escondida. */
  const relogio = setInterval(() => {
    if (!video.isConnected) { clearInterval(relogio); return; }
    voltar();
    const lb = document.querySelector('#lightbox');
    if (video.paused && !document.hidden && (!lb || lb.hidden)) tocar();
  }, 400);
  tocar();
}

function createConversation(opts) {
  const { feedEl, statusEl, logEvent = () => {}, realCheckout = false,
          slug = null, sessionId = null, adminHash = null } = opts;
  const getSpeed = () => Math.max(0.1, Number(typeof opts.speed === 'function' ? opts.speed() : opts.speed) || 1);
  let seq = 0, vars = {}, pendingPhone = null, flow = null;
  const fillVars = s => String(s || '').replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] || '');
  /* desfoque da exibição proporcional ao controle (27/12): antes o
     CSS somava 14px fixos e aliviar o controle não aliviava a tela.
     A derivada já vem borrada no nível escolhido; aqui entra só um
     reforço proporcional para suavizar a miniatura degradada. */
  const estiloBorrada = (blur, zoom = false) => {
    const nivel = Math.min(30, Math.max(0, Number(blur) || 0));
    const px = (nivel * (zoom ? 0.22 : 0.28)).toFixed(1);
    const escala = (1 + nivel / 150).toFixed(3);
    return ` style="filter:blur(${px}px) saturate(.92);transform:scale(${escala})"`;
  };
  const stamp = () => `<time>${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>`;

  function openLightbox(html, note) {
    ligarLightbox();
    /* pausa o loop de 10s do chat enquanto a ampliação está aberta;
       fecharLightbox retoma. A ampliação em si não tem loop: vídeo
       ampliado toca inteiro e fecha ao terminar. */
    document.querySelectorAll('video[data-loop10]').forEach(v => {
      try { v.pause(); } catch {}
    });
    $('#lightboxBody').innerHTML = html;
    $('#lightboxNote').textContent = note || '';
    $('#lightbox').hidden = false;
    /* vídeo ampliado: terminou a reprodução, fecha a ampliação
       sozinho e volta para a conversa (o X fecha antes, se quiser) */
    const video = $('#lightboxBody').querySelector('video');
    if (video) video.addEventListener('ended', fecharLightbox, { once: true });
    const btn = $('#lightboxClose');
    if (btn) { try { btn.focus({ preventScroll: true }); } catch {} }
  }

  async function run(flowData) {
    const my = ++seq;
    flow = flowData; vars = {}; pendingPhone = null;
    feedEl.innerHTML = '';
    const steps = [
      ...(flow.welcome || '').split('\n').map(t => t.trim()).filter(Boolean)
        .map(text => ({ id: 'welcome', type: 'text', text, waitSec: 0.6, typingSec: 0.8 })),
      ...flow.steps
    ];
    const scroll = () => { feedEl.scrollTop = feedEl.scrollHeight; };
    const add = html => {
      const d = document.createElement('div'); d.innerHTML = html;
      feedEl.append(d.firstElementChild); scroll(); return feedEl.lastElementChild;
    };
    logEvent('conversa_iniciada', null, flow.projectName || '');

    for (const step of steps) {
      if (seq !== my) return;
      if (step.typingSec > 0) { statusEl.textContent = 'digitando...'; await sleep(step.typingSec * 1000 / getSpeed()); }
      if (step.waitSec > 0) await sleep(step.waitSec * 1000 / getSpeed());
      if (seq !== my) return;
      statusEl.textContent = 'Online';
      logEvent('etapa_exibida', step, step.type);

      if (step.type === 'text') {
        add(`<div class="bubble">${esc(fillVars(step.text))}${stamp()}</div>`);
      }
      else if (step.type === 'photo' || step.type === 'album') {
        /* etapa Foto também aceita vídeo: o tipo vem gravado ou da
           extensão — antes era sempre 'image' e o vídeo virava foto
           quebrada/parada no chat */
        const items = step.type === 'photo'
          ? [{ url: step.url, poster: step.poster || '', protectedVideo: !!step.protectedVideo,
               kind: step.kind || (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(step.url || '') ? 'video' : 'image') }]
          : (step.items || []);
        const album = add(`<div class="album"></div>`);
        for (const item of items) {
          const blur = step.type === 'photo' ? step.blur : (item.kind === 'image' ? step.blurPhoto : step.blurVideo);
          const cell = document.createElement('button'); cell.className = 'cell';
          /* Mídia protegida: item.url aqui já é SÓ a derivada borrada
             (foto borrada ou capa borrada do vídeo), nunca o original.
             Ela aparece borrada no chat e amplia borrada ao tocar. */
          if (!item.url) cell.innerHTML = `<span class="badge">🔒 Protegido</span>`;
          else if (item.kind === 'video' && blur > 0 && item.protectedVideo)
            cell.innerHTML = `<video class="borrada"${estiloBorrada(blur)} src="${esc(item.url)}" ${item.poster ? `poster="${esc(item.poster)}"` : ''} autoplay muted loop preload="auto" playsinline></video><span class="badge">🔒 Protegido</span>${stamp()}`;
          else if (item.kind === 'video' && blur > 0)
            cell.innerHTML = `<img class="borrada"${estiloBorrada(blur)} src="${esc(item.url)}" alt=""><span class="badge">🔒 Protegido</span><span class="playLock">▶</span>${stamp()}`;
          else if (item.kind === 'video') cell.innerHTML = `<video src="${esc(item.url)}" autoplay muted loop preload="auto" playsinline></video>${stamp()}`;
          else cell.innerHTML = `<img${blur > 0 ? ` class="borrada"${estiloBorrada(blur)}` : ''} src="${esc(item.url)}" alt="">${blur > 0 ? '<span class="badge">🔒 Protegido</span>' : ''}${stamp()}`;
          cell.onclick = () => {
            if (!item.url)
              return openLightbox('<div style="font-size:64px">🔒</div>', 'Conteúdo protegido. O original não foi enviado.');
            if (item.kind === 'video' && (blur <= 0 || item.protectedVideo))
              return openLightbox(`<video${blur > 0 ? ` class="borradaZoom"${estiloBorrada(blur, true)}` : ''} src="${esc(item.url)}" controls autoplay playsinline></video>`,
                blur > 0 ? '🔒 Versão protegida — ampliada, mas continua borrada. O original não foi enviado para o seu aparelho.' : '');
            openLightbox(`<img${blur > 0 ? ` class="borradaZoom"${estiloBorrada(blur, true)}` : ''} src="${esc(item.url)}" alt="">`,
              blur > 0 ? '🔒 Versão protegida — ampliada, mas continua borrada. O original não foi enviado para o seu aparelho.' : '');
          };
          album.append(cell);
          /* vídeo limpo no chat: loop de 10s ao aparecer */
          if (item.kind === 'video' && (blur <= 0 || item.protectedVideo)) ligarLoop10s(cell.querySelector('video'));
        }
        scroll();
      }
      else if (step.type === 'testimonial') {
        /* Vários depoimentos na mesma etapa (28/12): cada foto/vídeo
           vira seu próprio card, com legenda, nome, cidade e estrelas
           daquela mídia — nunca mistura a legenda de uma com outra.
           Depoimento antigo de uma mídia só continua igual. */
        const items = testimonialItems(step);
        items.forEach((item, itemIndex) => {
          const kind = item.kind === 'video' ? 'video' : 'image';
          const blur = Number(step.blur) || 0;
          const rating = Math.min(5, Math.max(0, Math.round(Number(item.rating ?? 5) || 0)));
          const el = add(`<div class="testimonial">
            <div class="media">${item.url
              ? (kind === 'video' && blur > 0 && item.protectedVideo
                 ? `<video class="borrada"${estiloBorrada(blur)} src="${esc(item.url)}" ${item.poster ? `poster="${esc(item.poster)}"` : ''} autoplay muted loop preload="auto" playsinline></video><span class="badge">🔒 Protegido</span>`
                 : kind === 'video' && blur > 0
                 ? `<img class="borrada"${estiloBorrada(blur)} src="${esc(item.url)}" alt=""><span class="badge">🔒 Protegido</span><span class="playLock">▶</span>`
                 : kind === 'video' ? `<video src="${esc(item.url)}" autoplay muted loop preload="auto" playsinline></video>`
                 : `<img${blur > 0 ? ` class="borrada"${estiloBorrada(blur)}` : ''} src="${esc(item.url)}" alt="">${blur > 0 ? '<span class="badge">🔒 Protegido</span>' : ''}`)
              : '<span class="badge">🔒 Protegido</span>'}</div>
            ${rating ? `<div class="stars">${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}</div>` : ''}
            ${item.caption ? `<div class="caption">${esc(item.caption)}</div>` : ''}
            ${(item.author || item.city) ? `<div class="author">— ${esc(item.author)}${item.city ? ' · ' + esc(item.city) : ''} ${stamp()}</div>` : `<div class="author">${stamp()}</div>`}</div>`);
          logEvent('depoimento_exibido', step, item.author || `depoimento ${itemIndex + 1}`);
          if (kind === 'video' && (blur <= 0 || item.protectedVideo)) ligarLoop10s(el.querySelector('video'));
          const media = el.querySelector('.media');
          if (media && item.url) media.onclick = () => {
            if (kind === 'video' && (blur <= 0 || item.protectedVideo))
              return openLightbox(`<video${blur > 0 ? ` class="borradaZoom"${estiloBorrada(blur, true)}` : ''} src="${esc(item.url)}" controls autoplay playsinline></video>`,
                blur > 0 ? '🔒 Versão protegida — ampliada, mas continua borrada. O original não foi enviado.' : esc(item.caption));
            openLightbox(`<img${blur > 0 ? ` class="borradaZoom"${estiloBorrada(blur, true)}` : ''} src="${esc(item.url)}" alt="">`,
              blur > 0 ? '🔒 Versão protegida — ampliada, mas continua borrada. O original não foi enviado.' : esc(item.caption));
          };
        });
        scroll();
      }
      else if (step.type === 'buttons') {
        add(`<div class="bubble">${esc(fillVars(step.text))}${stamp()}</div>`);
        await new Promise(resolve => {
          const btns = [];
          for (const opt of step.options) {
            const b = add(`<button class="actionBtn">${esc(opt.label)}</button>`);
            btns.push(b);
            b.onclick = () => {
              btns.forEach(x => x.remove());
              logEvent('botao_tocado', step, opt.label);
              add(`<div class="bubble mine">${esc(opt.label)}${stamp()}</div>`);
              if (opt.reply) add(`<div class="bubble">${esc(fillVars(opt.reply))}${stamp()}</div>`);
              resolve();
            };
          }
          statusEl.textContent = 'aguardando resposta';
        });
        statusEl.textContent = 'Online';
      }
      else if (step.type === 'link') {
        add(`<div class="bubble">${esc(fillVars(step.text))}${stamp()}</div>`);
        const b = add(`<button class="actionBtn">↗ ${esc(step.label)}</button>`);
        b.onclick = () => { logEvent('link_tocado', step, step.label); window.open(step.url, '_blank', 'noopener'); };
      }
      else if (step.type === 'phone') {
        add(`<div class="bubble">${esc(fillVars(step.prompt))}${stamp()}</div>`);
        statusEl.textContent = 'aguardando telefone com DDD';
        await new Promise(resolve => { pendingPhone = { resolve, step, add }; });
        statusEl.textContent = 'Online';
      }
      else if (step.type === 'timer') {
        const el = add(`<div class="timerCard"><div>${esc(step.title)}</div>
          <output></output><div class="track"><div class="fill"></div></div></div>`);
        const out = el.querySelector('output'), fill = el.querySelector('.fill');
        const end = Date.now() + step.durationSec * 1000;
        const tick = () => {
          const left = Math.max(0, Math.round((end - Date.now()) / 1000));
          out.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
          fill.style.width = (100 * left / step.durationSec) + '%';
          if (left > 0 && seq === my) setTimeout(tick, 250);
        };
        tick();
        if (step.waitUntilEnd) await sleep(step.durationSec * 1000 / getSpeed());
      }
      else if (step.type === 'progress') {
        // Barra de progresso nativa: horizontal, texto acima e timer
        // ajustável no editor (5 a 20s). DOIS modelos, escolha dele
        // na etapa (28/12 — o novo é opcional, não substitui):
        //  - 'padrao' (fluxos já salvos, sem o campo): o de sempre,
        //    verde no começo, amarela na metade, vermelha no final,
        //    e ao chegar em 100% a conversa segue sozinha.
        //  - 'desbloqueio': vermelha no começo, amarela na metade e
        //    verde no final; no 100% o cadeado abre (desbloqueado),
        //    segura um instante para o lead ver, e só então avança.
        const desbloqueio = step.model === 'desbloqueio';
        const duracao = Math.min(20, Math.max(5, Number(step.durationSec) || 10));
        const hueInicial = desbloqueio ? 0 : 140;
        const el = add(`<div class="progressCard">
          <div class="progressText">${esc(fillVars(step.text))}</div>
          <div class="track"><div class="fill" style="width:0%;background:hsl(${hueInicial} 85% 42%)"></div></div>
          ${desbloqueio
            ? `<div class="progressFoot"><span class="progressLock" aria-label="Bloqueado">🔒</span>
               <span class="progressPct" style="color:hsl(0 85% 58%)">0%</span></div>`
            : '<div class="progressPct">0%</div>'}</div>`);
        const fill = el.querySelector('.fill'), pct = el.querySelector('.progressPct'),
              lock = el.querySelector('.progressLock');
        statusEl.textContent = 'preparando...';
        const totalMs = duracao * 1000 / getSpeed();
        await new Promise(resolve => {
          const inicio = performance.now();
          const tick = agora => {
            if (seq !== my) return resolve();
            const frac = Math.min(1, (agora - inicio) / totalMs);
            fill.style.width = (frac * 100) + '%';
            /* cor conforme o modelo, transição suave pela metade:
               padrão verde→amarela→vermelha; desbloqueio o inverso */
            const hue = desbloqueio
              ? (frac <= 0.5 ? 45 * (frac / 0.5) : 45 + 95 * ((frac - 0.5) / 0.5))
              : (frac <= 0.5 ? 140 - 95 * (frac / 0.5) : 45 - 45 * ((frac - 0.5) / 0.5));
            fill.style.background = `hsl(${hue} 85% 42%)`;
            pct.style.color = `hsl(${hue} 85% 55%)`;
            pct.textContent = Math.round(frac * 100) + '%';
            if (frac < 1) requestAnimationFrame(tick);
            else resolve();
          };
          requestAnimationFrame(tick);
        });
        if (seq !== my) return;
        if (desbloqueio && lock) {
          /* 100%: cadeado aberto = desbloqueado, com destaque verde;
             segura ~1,4s (na velocidade da prévia) antes de avançar */
          fill.style.width = '100%';
          fill.style.background = 'hsl(140 85% 42%)';
          pct.style.color = 'hsl(140 85% 55%)';
          pct.textContent = '100%';
          lock.textContent = '🔓';
          lock.setAttribute('aria-label', 'Desbloqueado');
          lock.classList.add('unlocked');
          el.classList.add('unlocked');
          scroll();
          await sleep(1400 / getSpeed());
          if (seq !== my) return;
        }
        statusEl.textContent = 'Online';
        logEvent('progresso_concluido', step, `${duracao}s${desbloqueio ? ' desbloqueio' : ''}`);
      }
      else if (step.type === 'animation') {
        /* Etapa só de animações prontas (28/12): modelo escolhido no
           editor, timer ajustável, sem subir vídeo. Ao concluir (com
           uma segurada curta no estado final), o fluxo avança.
           Modelos novos: sirene de alerta, radar circular e timer
           regressivo (10 minutos remaining, ajustável). No timer
           regressivo o padrão é a conversa SEGUIR com o relógio
           contando no card (urgência sem travar o lead por minutos);
           ele pode trocar no editor para segurar a etapa até zerar. */
        const model = ['barra-desbloqueio','circulo-desbloqueio','verificacao','sucesso',
          'sirene','radar','timer-regressivo']
          .includes(step.model) ? step.model : 'barra-desbloqueio';
        const textoPadrao = {
          'sirene': '🚨 Atenção!', 'radar': 'Localizando...',
          'timer-regressivo': '⏰ Tempo restante',
        }[model];
        const texto = esc(fillVars(step.text || textoPadrao || ''));
        const circulo = model === 'circulo-desbloqueio' || model === 'sucesso';
        const minutos = Math.min(60, Math.max(1, Math.round(Number(step.countdownMin) || 10)));
        const mmss = seg => `${String(Math.floor(seg / 60)).padStart(2, '0')}:${String(seg % 60).padStart(2, '0')}`;
        const el = add(`<div class="animationCard animation-${model}">
          <div class="animationText">${texto}</div>
          ${circulo ? `<div class="animationCircleWrap">
              <svg class="animationCircle" viewBox="0 0 120 120" aria-hidden="true">
                <circle class="animationTrack" cx="60" cy="60" r="52"></circle>
                <circle class="animationRing" cx="60" cy="60" r="52"></circle>
              </svg>
              <div class="animationCenter"><span class="animationPct">0%</span>
                <span class="animationIcon" hidden>${model === 'sucesso' ? '✅' : '🔓'}</span></div>
            </div>`
          : model === 'verificacao' ? `<div class="animationShieldWrap">
              <span class="animationPulse"></span><span class="animationPulse p2"></span>
              <span class="animationShield">🛡️</span></div>
            <div class="track"><div class="fill" style="width:0%"></div></div>
            <div class="progressPct">0%</div>`
          : model === 'sirene' ? `<div class="animationSirenWrap" aria-hidden="true">
              <span class="sirenBeams"></span>
              <span class="sirenGlow"></span><span class="sirenGlow g2"></span>
              <span class="sirenIcon">🚨</span></div>
            <div class="track"><div class="fill" style="width:0%;background:hsl(0 85% 45%)"></div></div>
            <div class="progressPct" style="color:hsl(0 85% 58%)">0%</div>`
          : model === 'radar' ? `<div class="animationRadarWrap" aria-hidden="true">
              <span class="radarSweep"></span>
              <span class="radarBlip b1"></span><span class="radarBlip b2"></span>
              <span class="radarBlip b3"></span><span class="radarCenter"></span></div>
            <div class="track"><div class="fill" style="width:0%;background:hsl(140 85% 42%)"></div></div>
            <div class="progressPct" style="color:hsl(140 85% 55%)">0%</div>`
          : model === 'timer-regressivo' ? `<div class="animationCountdown" role="timer"
              aria-label="Tempo restante">${mmss(minutos * 60)}</div>
            <div class="animationRemaining">remaining</div>
            <div class="track"><div class="fill" style="width:100%;background:hsl(140 85% 42%)"></div></div>`
          : `<div class="track"><div class="fill" style="width:0%;background:hsl(0 85% 42%)"></div></div>
            <div class="progressFoot"><span class="progressLock" aria-label="Bloqueado">🔒</span>
              <span class="progressPct" style="color:hsl(0 85% 58%)">0%</span></div>`}
        </div>`);
        const fill = el.querySelector('.fill'), pct = el.querySelector('.animationPct, .progressPct'),
              ring = el.querySelector('.animationRing'), icon = el.querySelector('.animationIcon'),
              lock = el.querySelector('.progressLock'), shield = el.querySelector('.animationShield'),
              siren = el.querySelector('.sirenIcon'), countdown = el.querySelector('.animationCountdown');

        if (model === 'timer-regressivo') {
          /* Contagem regressiva: padrão 'seguir' — o card fica
             contando e a conversa continua na hora (urgência sem
             travar o lead); 'aguardar' segura a etapa até zerar,
             escolha dele no editor. Na prévia, a velocidade acelera
             o relógio para ele conseguir conferir o final. */
          const aguardar = step.countdownAdvance === 'aguardar';
          const totalSeg = minutos * 60;
          const velocidade = getSpeed();
          const fim = Date.now() + totalSeg * 1000 / velocidade;
          logEvent('timer_regressivo_exibido', step, `${minutos}min ${aguardar ? 'aguardar' : 'seguir'}`);
          await new Promise(resolve => {
            const tick = () => {
              if (seq !== my || !el.isConnected) return resolve();
              const restante = Math.max(0, Math.ceil((fim - Date.now()) / 1000 * velocidade));
              const fracRestante = totalSeg ? restante / totalSeg : 0;
              /* verde com tempo de sobra, amarelo na metade final,
                 vermelho piscando no último minuto */
              const hue = restante <= 60 ? 0 : fracRestante <= 0.5 ? 45 : 140;
              if (countdown) {
                countdown.textContent = mmss(restante);
                countdown.style.color = `hsl(${hue} 85% ${restante <= 60 ? 58 : 55}%)`;
                countdown.classList.toggle('urgente', restante > 0 && restante <= 60);
              }
              if (fill) {
                fill.style.width = (fracRestante * 100) + '%';
                fill.style.background = `hsl(${hue} 85% 42%)`;
              }
              if (restante > 0) {
                if (aguardar) setTimeout(tick, 250);
                else { setTimeout(tick, 250); resolve(); }
              } else {
                el.classList.add('done', 'expired');
                if (countdown) countdown.textContent = '00:00';
                logEvent('timer_regressivo_zerou', step, `${minutos}min`);
                resolve();
              }
            };
            tick();
          });
          if (seq !== my) return;
          statusEl.textContent = 'Online';
        } else {
          const duracao = Math.min(20, Math.max(3, Number(step.durationSec) || 5));
          const circunferencia = 2 * Math.PI * 52;
          if (ring) {
            ring.style.strokeDasharray = String(circunferencia);
            ring.style.strokeDashoffset = String(circunferencia);
          }
          statusEl.textContent = 'preparando...';
          const totalMs = duracao * 1000 / getSpeed();
          await new Promise(resolve => {
            const inicio = performance.now();
            const tick = agora => {
              if (seq !== my) return resolve();
              const frac = Math.min(1, (agora - inicio) / totalMs);
              /* desbloqueio: vermelho -> amarelo (metade) -> verde;
                 verificação/sucesso/radar já nascem em verde;
                 sirene fica vermelha o tempo todo (alerta) */
              const hue = model === 'verificacao' || model === 'sucesso' || model === 'radar' ? 140
                : model === 'sirene' ? 0
                : frac <= 0.5 ? 45 * (frac / 0.5) : 45 + 95 * ((frac - 0.5) / 0.5);
              if (fill) { fill.style.width = (frac * 100) + '%'; fill.style.background = `hsl(${hue} 85% 42%)`; }
              if (ring) {
                ring.style.strokeDashoffset = String(circunferencia * (1 - frac));
                ring.style.stroke = `hsl(${hue} 85% 45%)`;
              }
              if (pct) { pct.textContent = Math.round(frac * 100) + '%'; pct.style.color = `hsl(${hue} 85% 55%)`; }
              if (frac < 1) requestAnimationFrame(tick);
              else resolve();
            };
            requestAnimationFrame(tick);
          });
          if (seq !== my) return;
          el.classList.add('done');
          if (lock) {
            lock.textContent = '🔓';
            lock.setAttribute('aria-label', 'Desbloqueado');
            lock.classList.add('unlocked');
          }
          if (icon) { icon.hidden = false; if (pct) pct.hidden = true; }
          if (shield) shield.textContent = '✅';
          if (siren) siren.textContent = '✅';
          scroll();
          await sleep(1100 / getSpeed());
          if (seq !== my) return;
          statusEl.textContent = 'Online';
          logEvent('animacao_concluida', step, `${model} ${duracao}s`);
        }
      }
      else if (step.type === 'checkout') {
        await renderCheckout(step, add, my);
        if (seq !== my) return;
      }
      scroll();
    }
    statusEl.textContent = 'Online';
    logEvent('conversa_concluida', null, '');
  }

  async function renderCheckout(step, add, my) {
    logEvent('checkout_exibido', step, step.product);
    const el = add(`<div class="checkout">
      ${realCheckout ? '' : '<span class="seal">PRÉVIA — EXEMPLO NÃO PAGÁVEL</span>'}
      <h3>${esc(step.product)}</h3>
      <div class="small">Pague com Pix aqui mesmo na conversa.</div>
      <div class="bumps"></div>
      <div class="total"></div>
      <!-- Sem formulário: o lead não informa nome/e-mail/CPF/telefone.
           A gateway exige dados do pagador; eles são fixos/gerados no
           servidor (configuráveis no editor) e nunca aparecem aqui.
           Na tela só produto, bumps, valor, QR code e copia e cola. -->
      <button class="gerar primary">Gerar Pix</button>
      <div class="pixArea" hidden>
        <div class="qrBox" role="img" aria-label="QR code do Pix"></div>
        <div class="small qrErro" style="color:#c0392b"></div>
        <label>Pix copia e cola</label>
        <textarea readonly rows="3"></textarea>
        <button class="copy">Copiar código Pix</button>
        <div class="small expires"></div>
        <div class="small">Confira o recebedor no app do banco antes de confirmar.</div>
        <button class="paid primary">Já paguei</button>
        <div class="small aguardando"></div>
      </div>
      <div class="small erro" style="color:#c0392b"></div>
    </div>`);
    const chosen = new Set();
    const total = () => Number(step.price || 0) +
      (step.bumps || []).filter((_, i) => chosen.has(i)).reduce((s, b) => s + Number(b.price || 0), 0);
    const refresh = () => { el.querySelector('.total').textContent = brl(total()); };
    (step.bumps || []).forEach((bump, i) => {
      const label = document.createElement('label'); label.className = 'bump';
      label.innerHTML = `<input type="checkbox"><span><b>${esc(bump.label)}</b> — ${brl(bump.price)}<br><span class="small">${esc(bump.desc || '')}</span></span>`;
      label.querySelector('input').onchange = e => {
        e.target.checked ? chosen.add(i) : chosen.delete(i);
        logEvent(e.target.checked ? 'bump_marcado' : 'bump_desmarcado', step, bump.label);
        refresh();
      };
      el.querySelector('.bumps').append(label);
    });
    refresh();
    statusEl.textContent = 'aguardando pagamento';

    await new Promise(resolve => {
      let orderCode = null, pollTimer = null, countdown = null, done = false;
      const finish = () => {
        if (done) return; done = true;
        clearInterval(pollTimer); clearInterval(countdown);
        statusEl.textContent = 'Online';
        resolve();
      };
      const erro = msg => { el.querySelector('.erro').textContent = msg || ''; };
      /* QR gerado no navegador a partir do copia e cola, com a
         biblioteca local /assets/qrcode.js. Histórico: vinha de um
         CDN 404 (canvas em branco); a cópia local entrou, mas na
         tela do Fábio continuou sem QR — a aba dele podia estar com
         HTML/código de antes da correção (sem a tag do gerador) e,
         com 2 bumps, o card fica alto e a rolagem para o fim da
         conversa deixava o QR fora da área visível. Agora:
         - se o gerador não veio na página, ele é buscado na hora,
           com endereço novo que fura cache, e o desenho espera;
         - o QR é SVG (não canvas): não nasce em branco nem perde
           o desenho se o card for copiado/re-renderizado;
         - ao gerar, a conversa rola ATÉ o QR, não para o fim;
         - sucesso e falha vão para o funil (qr_desenhado/qr_falhou),
           para dar para provar pelo banco o que a tela fez. */
      const garantirGeradorQr = () => new Promise((resolve, reject) => {
        if (typeof qrcode === 'function') return resolve();
        const s = document.createElement('script');
        s.src = '/assets/qrcode.js?v=20261228-qrfix2';
        s.onload = () => typeof qrcode === 'function'
          ? resolve() : reject(new Error('gerador de QR carregou vazio'));
        s.onerror = () => reject(new Error('gerador de QR não carregou'));
        document.head.append(s);
      });
      const drawQr = async code => {
        const box = el.querySelector('.qrBox');
        const qrErro = el.querySelector('.qrErro');
        try {
          await garantirGeradorQr();
          const qr = qrcode(0, 'M');
          qr.addData(code);
          qr.make();
          box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
          if (!box.querySelector('svg')) throw new Error('QR não desenhou');
          qrErro.textContent = '';
          logEvent('qr_desenhado', step, `${qr.getModuleCount()} modulos`);
          /* rola até o QR ficar visível no feed (card com bumps é
             alto; rolar para o fim escondia o QR acima da tela) */
          requestAnimationFrame(() => box.scrollIntoView({ block: 'center' }));
          return true;
        } catch (err) {
          qrErro.textContent = 'Não foi possível desenhar o QR code. Use o Pix copia e cola abaixo.';
          logEvent('qr_falhou', step, String(err?.message || err));
          return false;
        }
      };

      async function checkPaid(manual) {
        if (!orderCode || done) return;
        const { data } = await edgeFn('balao-criar-cobranca', { code: orderCode, check: true });
        if (data?.status === 'pagamento_aprovado') {
          logEvent('pagamento_confirmado', step, orderCode);
          el.querySelector('.aguardando').textContent = 'Pagamento confirmado ✅';
          finish();
        } else if (manual) {
          el.querySelector('.aguardando').textContent =
            'Ainda não caiu por aqui. Assim que o banco confirmar, a conversa continua sozinha.';
        }
      }

      el.querySelector('.gerar').onclick = async e => {
        erro('');
        if (!realCheckout) {
          // Prévia do editor: simulação marcada, nunca finge venda
          // real — mas mostra o QR de exemplo, como o lead veria.
          logEvent('pagamento_simulado', step, step.product);
          const exemplo = 'PREVIA BALAO - EXEMPLO NAO PAGAVEL';
          el.querySelector('.pixArea').hidden = false;
          e.target.hidden = true;
          el.querySelector('textarea').value = exemplo;
          el.querySelector('.expires').textContent = 'Exemplo da prévia — nenhum pagamento real.';
          el.querySelector('.copy').disabled = true;
          el.querySelector('.paid').disabled = true;
          await drawQr(exemplo);
          return finish();
        }
        e.target.disabled = true; e.target.textContent = 'Gerando seu Pix...';
        try {
          if (!orderCode) {
            const order = await rpc('balao_create_order', {
              p_slug: slug, p_step_id: step.id, p_bumps: [...chosen],
              p_customer: {}, /* pagador fixo/gerado no servidor */ p_session: sessionId, p_admin_hash: adminHash,
            });
            orderCode = order.code;
            el.querySelector('.total').textContent = brl(order.total_cents / 100);
            logEvent('pedido_criado', step, orderCode);
          }
          const { ok, data } = await edgeFn('balao-criar-cobranca', { code: orderCode });
          if (!ok || !data?.pix?.copy_paste) {
            throw new Error(data?.error || 'Não foi possível gerar o Pix agora. Tente de novo.');
          }
          const code = data.pix.copy_paste;
          el.querySelector('.pixArea').hidden = false;
          e.target.hidden = true;
          el.querySelectorAll('.bump input').forEach(i => i.disabled = true);
          el.querySelector('textarea').value = code;
          await drawQr(code);
          logEvent('pix_gerado', step, data.gateway || '');
          let left = (step.expiresMin || 15) * 60;
          if (data.pix.expiration) {
            const diff = Math.round((new Date(data.pix.expiration) - Date.now()) / 1000);
            if (diff > 0) left = diff;
          }
          const expEl = el.querySelector('.expires');
          const tick = () => {
            expEl.textContent = left > 0
              ? `Este código expira em ${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`
              : 'Código expirado. Toque em gerar novamente.';
            if (left === 0) logEvent('pix_expirado', step, orderCode);
            left--;
          };
          tick(); countdown = setInterval(tick, 1000);
          el.querySelector('.copy').onclick = async ev => {
            try { await navigator.clipboard.writeText(code); ev.target.textContent = 'Código copiado! ✓'; }
            catch { el.querySelector('textarea').select(); }
            logEvent('pix_copiado', step, orderCode);
          };
          el.querySelector('.paid').onclick = () => checkPaid(true);
          pollTimer = setInterval(() => { if (seq === my) checkPaid(false); }, 4000);
        } catch (err) {
          erro(err.message);
          e.target.disabled = false; e.target.textContent = 'Gerar Pix';
        }
      };
    });
  }

  function handleComposer(text, feedEl2) {
    const addMine = () => {
      const d = document.createElement('div');
      d.innerHTML = `<div class="bubble mine">${esc(text)}${stamp()}</div>`;
      feedEl2.append(d.firstElementChild); feedEl2.scrollTop = feedEl2.scrollHeight;
    };
    if (pendingPhone) {
      const { step, resolve, add } = pendingPhone;
      const ok = validPhone(text, step.onlyMobile);
      addMine();
      if (!ok) {
        logEvent('telefone_recusado', step, '');
        add(`<div class="bubble">${esc(step.invalidText)}${stamp()}</div>`);
        return;
      }
      vars.telefone = ok.pretty; vars.telefoneDigits = ok.digits;
      logEvent('telefone_aceito', step, '');
      add(`<div class="bubble">${esc(fillVars(step.successText))}${stamp()}</div>`);
      pendingPhone = null; resolve();
      return;
    }
    addMine();
    if (flow?.defaultReply) setTimeout(() => {
      const d = document.createElement('div');
      d.innerHTML = `<div class="bubble">${esc(fillVars(flow.defaultReply))}${stamp()}</div>`;
      feedEl2.append(d.firstElementChild); feedEl2.scrollTop = feedEl2.scrollHeight;
    }, 900);
  }

  return { run, handleComposer, stop: () => { seq++; } };
}

function wireComposer(form, conversation, feedEl) {
  if (!form) return;
  form.onsubmit = e => {
    e.preventDefault();
    const input = form.querySelector('input');
    const text = input.value.trim(); if (!text) return;
    input.value = '';
    conversation.handleComposer(text, feedEl);
  };
}
