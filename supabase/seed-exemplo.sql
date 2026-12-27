insert into public.balao_flows (slug, name, published, data) values (
  'exemplo', 'Exemplo — Kit Viagem', false,
  $json${
  "version": 1,
  "projectName": "Exemplo — Kit Viagem",
  "botName": "Bia · Viagem Boa",
  "avatarUrl": "",
  "welcome": "Oi! Eu sou a Bia, da Viagem Boa ✈️\nQue bom te ver por aqui!",
  "defaultReply": "Anotado! Se quiser, é só tocar nos botões da conversa que eu te guio.",
  "appearance": {"theme":"dark","bg":"#0b141a","bubbleBot":"#202c33","bubbleUser":"#005c4b","button":"#00a884"},
  "steps": [
    {"id":"s1","type":"text","waitSec":0.8,"typingSec":1.2,"text":"Montei um kit de viagem completo pra você não esquecer nada na próxima trip. Olha ele aí:"},
    {"id":"s2","type":"album","waitSec":0.8,"typingSec":0,"blurPhoto":0,"blurVideo":0,"items":[
      {"kind":"image","url":"https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=800"},
      {"kind":"image","url":"https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=800"}]},
    {"id":"s3","type":"testimonial","waitSec":0.8,"typingSec":1.2,"kind":"image","blur":0,"rating":5,
     "url":"https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=800",
     "caption":"Exemplo de depoimento: troca esta foto e esta legenda pela prova real de um cliente seu, com autorização — é aqui, depois do álbum e antes do preço, que a prova mais converte.",
     "author":"Cliente de exemplo","city":""},
    {"id":"s4","type":"timer","waitSec":1,"typingSec":0,"title":"Condição de lançamento vale por","durationSec":300,"waitUntilEnd":false},
    {"id":"s5","type":"buttons","waitSec":0.8,"typingSec":1.2,"text":"Quer que eu reserve um kit pra você?","options":[
      {"label":"Quero reservar 🙌","reply":"Perfeito! Só preciso do seu WhatsApp pra confirmar a reserva."},
      {"label":"Só olhando por enquanto","reply":"Sem problema! Mas deixa seu WhatsApp que te aviso se o preço cair."}]},
    {"id":"s6","type":"phone","waitSec":0.8,"typingSec":1.2,"onlyMobile":true,
     "prompt":"Me passa seu WhatsApp com DDD (ex.: 11 98765-4321):",
     "invalidText":"Esse número não parece válido. Confere o DDD e os dígitos e tenta de novo?",
     "successText":"Anotado: {{telefone}} ✅"},
    {"id":"s7","type":"text","waitSec":0.8,"typingSec":1.4,"text":"Pra garantir o seu kit com a condição de lançamento, é só pagar no Pix aqui mesmo na conversa 👇"},
    {"id":"s8","type":"checkout","waitSec":0.8,"typingSec":1,"product":"Kit Viagem Completo (exemplo)","price":49.9,"expiresMin":15,"bumps":[
      {"label":"Guia de destinos em PDF","desc":"Roteiros prontos de 12 praias do Brasil","price":14.9},
      {"label":"Seguro viagem essencial","desc":"Cobertura básica pra viajar tranquilo","price":19.9}]},
    {"id":"s9","type":"text","waitSec":0.8,"typingSec":1.2,"text":"Pronto! Pagamento confirmado ✅ Te mando os detalhes aqui e no seu WhatsApp {{telefone}}. Boa viagem! 🌴"}
  ]
}$json$::jsonb)
on conflict (slug) do nothing;
select slug, name, published from public.balao_flows;
