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
