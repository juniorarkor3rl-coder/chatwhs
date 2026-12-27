'use strict';
/* Balão — página pública do visitante.
   Endereço por projeto: /f/<slug> (ou ?f=<slug>). ?teste=1 marca os
   eventos como teste, separados dos visitantes reais no funil. */
(async () => {
  const params = new URLSearchParams(location.search);
  const slug = params.get('f') || location.pathname.match(/^\/f\/([a-z0-9-]+)/)?.[1] || '';
  const isTest = params.get('teste') === '1';
  const sessionId = sessionStorage.getItem('balao_session') ||
    (sessionStorage.setItem('balao_session', crypto.randomUUID()), sessionStorage.getItem('balao_session'));
  const feedEl = $('#feed'), statusEl = $('#status');
  $('#lightboxClose').onclick = () => { $('#lightbox').hidden = true; $('#lightboxBody').innerHTML = ''; };

  const logEvent = (type, step, detail) => {
    rpc('balao_log_event', {
      p_slug: slug, p_session: sessionId, p_is_test: isTest, p_type: type,
      p_step_id: step?.id || null, p_step_type: step?.type || null, p_detail: detail || null,
    }).catch(() => {});
  };

  let result = null;
  try { result = slug ? await rpc('balao_get_public_flow', { p_slug: slug }) : null; } catch {}
  if (!result) {
    $('#botName').textContent = 'Página não encontrada';
    feedEl.innerHTML = '<div class="bubble">Este link não está ativo. Confira o endereço e tente de novo.</div>';
    return;
  }
  const flow = result.data;
  document.title = flow.botName || result.name;
  $('#botName').textContent = flow.botName || result.name;
  if (flow.avatarUrl) $('#avatar').style.backgroundImage =
    `url("${flow.avatarUrl.replaceAll('"', '%22')}")`;
  applyAppearance($('#phone'), flow.appearance);

  const conversation = createConversation({
    feedEl, statusEl, logEvent, realCheckout: true, slug, sessionId,
  });
  wireComposer($('#composer'), conversation, feedEl);
  conversation.run(flow);
})();
