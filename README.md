# Balão 🎈

Editor de chatbot de vendas estilo WhatsApp, reaproveitável para vários
projetos digitais. Cada projeto tem seu fluxo, seu link `/f/<endereço>`,
seus eventos de funil e seu checkout Pix dentro da conversa.

## Como está montado

- **Site** (`public/`): página do visitante (`index.html`, link `/f/<slug>`)
  e editor protegido (`editor.html`, mesma senha do admin das lojas).
  Sem build: HTML/CSS/JS puro, pronto para Cloudflare Pages/Workers.
- **Banco** (Supabase das lojas, tabelas separadas `balao_flows`,
  `balao_events`, `balao_orders`): ver `supabase/schema.sql`. WAP e Cruz
  não foram tocadas.
- **Pix**: Edge Functions `balao-criar-cobranca` (gateway ativo das lojas,
  CloudPag principal com failover), `balao-webhook-cloudpag` e
  `balao-media-blur` (derivada borrada gerada no servidor).
  Total recalculado no servidor; a conversa só continua após pagamento
  confirmado no servidor. Botão "já paguei" só consulta, nunca libera.
- **Desfoque protegido**: mídia com blur > 0 chega ao lead só como derivada
  borrada gerada no servidor; a URL original nunca sai do banco.
- **Funil**: eventos por etapa e por sessão desde o dia 1, com aba Funil no
  editor separando visitantes reais de testes (`?teste=1` no link).

## Para publicar (passos do Fábio)

1. **GitHub**: criar repositório privado `balao` (o app conectado não tem
   permissão de criar). Depois o Lucky publica estes arquivos nele.
2. **Cloudflare**: Computação → Workers e Pages → Criar aplicativo →
   conectar o repositório `balao`. Sem comando de build; diretório de
   saída `public` (Pages) ou usar o `wrangler.toml` (Workers).
3. **Domínio**: rota `balao.acessobr.store/*` no Worker/Pages + registro
   DNS proxied `balao` (igual ao feito na Cruz). Editor em
   `balao.acessobr.store/editor`, visitante em
   `balao.acessobr.store/f/<endereço-do-projeto>`.
4. **Webhook CloudPag** (opcional, recomendado): no painel da CloudPag,
   adicionar webhook adicional apontando para
   `https://tvetgdaeokfsbeeypeos.supabase.co/functions/v1/balao-webhook-cloudpag`
   com o mesmo segredo já cadastrado. Sem isso, a confirmação acontece por
   consulta automática no servidor enquanto o lead está na conversa.

## Uso

1. Entrar no editor com a senha do admin.
2. Abrir o projeto de exemplo ou criar um novo; definir o endereço
   (ex.: `meu-produto`) na aba Ajustes.
3. Montar as etapas, conferir na prévia, testar com Pix real no botão
   Testar (eventos marcados como teste).
4. Marcar **Publicado**, salvar e divulgar `.../f/meu-produto`.
5. Acompanhar abandono por etapa na aba Funil.

A etapa **Animação** traz modelos prontos sem subir vídeo: barra de
desbloqueio, círculo de desbloqueio, verificação e sucesso, com
texto e timer ajustável de 3 a 20 segundos; ao concluir, a conversa
segue sozinha.

## Mídia enviada do computador

Nas etapas Foto e Álbum, o botão **Enviar do computador**
(ou arrastar o arquivo para a etapa) manda foto/vídeo direto do
aparelho, sem precisar de link. Na etapa **Depoimento**, selecionar
várias fotos/vídeos de uma vez cria um card para cada mídia, com a
foto disposta e a legenda embaixo dela (nome, cidade e estrelas
também são de cada card); nada sobe para o Supabase até tocar em
**Enviar depoimentos para o Supabase**, e depois do envio a legenda
continua editável no card. No chat, cada depoimento aparece no seu
card, com a sua legenda correspondente. A foto é reduzida no navegador para
no máximo 1280px em WebP leve; vídeo até 16 MB vai como está e,
acima disso, é comprimido no navegador (leva o tempo do vídeo, até
3 minutos) para caber no celular do lead. Os arquivos ficam no
bucket `balao-media` do Supabase Storage, com escrita só pela função
`balao-media-upload` após conferir a senha do admin; o fluxo guarda
só a URL. O campo de link continua funcionando, e mídia com desfoque
segue protegida: foto aparece borrada no chat (agrupada de 2 em 2 no
álbum) e amplia borrada ao tocar; vídeo vira capa borrada, sem
reproduzir. O visitante recebe só a derivada borrada gerada no
servidor, nunca o original.
