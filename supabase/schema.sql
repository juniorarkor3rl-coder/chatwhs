-- Balão: plataforma de chatbot de vendas reaproveitável (vários projetos).
-- Tabelas próprias balao_* no mesmo Supabase das lojas; WAP/Cruz intocadas.
-- Acesso público só via RPCs security definer; RLS ligada sem policies.

create table if not exists public.balao_flows (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  name text not null,
  data jsonb not null,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.balao_events (
  id bigint generated always as identity primary key,
  flow_slug text not null,
  session_id text not null,
  is_test boolean not null default false,
  type text not null,
  step_id text,
  step_type text,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists balao_events_slug_idx on public.balao_events (flow_slug, created_at desc);
create index if not exists balao_events_session_idx on public.balao_events (flow_slug, session_id);

create table if not exists public.balao_orders (
  code text primary key,
  flow_slug text not null,
  step_id text,
  product text not null,
  bumps jsonb not null default '[]'::jsonb,
  total_cents integer not null check (total_cents > 0),
  customer jsonb not null default '{}'::jsonb,
  session_id text,
  status text not null default 'aguardando_pagamento',
  gateway text,
  cloudpag_transaction_id text,
  cloudpag_idempotency_key text,
  cloudpag_request_body jsonb,
  cloudpag_status text,
  pix_expiration timestamptz,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create unique index if not exists balao_orders_cloudpag_tx_idx
  on public.balao_orders (cloudpag_transaction_id) where cloudpag_transaction_id is not null;

alter table public.balao_flows enable row level security;
alter table public.balao_events enable row level security;
alter table public.balao_orders enable row level security;

-- ---------- sanitização do fluxo público ----------
-- Mídia com blur>0: visitante recebe só a derivada (step.blurred); a URL
-- original nunca sai do servidor. Vídeo protegido recebe a derivada
-- borrada EM MOVIMENTO (blurredVideoUrl) + capa (poster), para rodar
-- borrado em loop no chat. Checkout: sem pixCode/provider/webhook.
create or replace function public.balao_sanitize_flow(p_data jsonb)
returns jsonb language plpgsql immutable as $$
declare
  v_steps jsonb := '[]'::jsonb;
  v_step jsonb; v_items jsonb; v_item jsonb; v_blur numeric; v_first jsonb;
begin
  for v_step in select value from jsonb_array_elements(coalesce(p_data->'steps','[]'::jsonb))
  loop
    if v_step->>'type' = 'photo'
       and coalesce((v_step->>'blur')::numeric,0) > 0 then
      if v_step->>'kind' = 'video' and coalesce(v_step->>'blurredVideoUrl','') <> '' then
        v_step := jsonb_set(v_step, '{poster}', to_jsonb(coalesce(v_step->>'blurred','')));
        v_step := jsonb_set(v_step, '{url}', to_jsonb(v_step->>'blurredVideoUrl'));
        v_step := jsonb_set(v_step, '{protectedVideo}', 'true'::jsonb);
      else
        v_step := jsonb_set(v_step, '{url}', to_jsonb(coalesce(v_step->>'blurred','')));
      end if;
    end if;
    -- Depoimento com vários cards: cada item leva sua legenda e, com
    -- blur>0, só a derivada borrada. Item pendente (ainda não enviado
    -- pelo editor) nunca vai para o visitante. Formato antigo de uma
    -- mídia só continua funcionando pelos campos soltos da etapa.
    if v_step->>'type' = 'testimonial' then
      if jsonb_typeof(v_step->'items') = 'array'
         and jsonb_array_length(v_step->'items') > 0 then
        v_items := '[]'::jsonb;
        for v_item in select value from jsonb_array_elements(v_step->'items')
        loop
          if coalesce((v_item->>'pending')::boolean, false) then
            continue;
          end if;
          if coalesce((v_step->>'blur')::numeric,0) > 0 then
            if v_item->>'kind' = 'video'
               and coalesce(v_item->>'blurredVideoUrl','') <> '' then
              v_item := jsonb_set(v_item, '{poster}', to_jsonb(coalesce(v_item->>'blurred','')));
              v_item := jsonb_set(v_item, '{url}', to_jsonb(v_item->>'blurredVideoUrl'));
              v_item := jsonb_set(v_item, '{protectedVideo}', 'true'::jsonb);
            else
              v_item := jsonb_set(v_item, '{url}', to_jsonb(coalesce(v_item->>'blurred','')));
              v_item := v_item - 'poster' - 'protectedVideo';
            end if;
          end if;
          v_items := v_items || (v_item - 'blurred' - 'blurredFor'
                                 - 'blurredVideoUrl' - 'blurredVideoFor'
                                 - 'pending' - 'localId' - 'fileName');
        end loop;
        v_step := jsonb_set(v_step, '{items}', v_items);
        -- campos antigos espelham o primeiro card já sanitizado
        v_first := v_items->0;
        if v_first is not null then
          v_step := jsonb_set(v_step, '{kind}', to_jsonb(coalesce(v_first->>'kind','image')));
          v_step := jsonb_set(v_step, '{url}', to_jsonb(coalesce(v_first->>'url','')));
          v_step := jsonb_set(v_step, '{caption}', to_jsonb(coalesce(v_first->>'caption','')));
          v_step := jsonb_set(v_step, '{author}', to_jsonb(coalesce(v_first->>'author','')));
          v_step := jsonb_set(v_step, '{city}', to_jsonb(coalesce(v_first->>'city','')));
          v_step := jsonb_set(v_step, '{rating}', coalesce(v_first->'rating','5'::jsonb));
          if coalesce(v_first->>'poster','') <> '' then
            v_step := jsonb_set(v_step, '{poster}', to_jsonb(v_first->>'poster'));
          else
            v_step := v_step - 'poster';
          end if;
          if coalesce((v_first->>'protectedVideo')::boolean, false) then
            v_step := jsonb_set(v_step, '{protectedVideo}', 'true'::jsonb);
          else
            v_step := v_step - 'protectedVideo';
          end if;
        else
          v_step := jsonb_set(v_step, '{url}', '""'::jsonb);
          v_step := v_step - 'poster' - 'protectedVideo';
        end if;
      elsif coalesce((v_step->>'blur')::numeric,0) > 0 then
        if v_step->>'kind' = 'video' and coalesce(v_step->>'blurredVideoUrl','') <> '' then
          v_step := jsonb_set(v_step, '{poster}', to_jsonb(coalesce(v_step->>'blurred','')));
          v_step := jsonb_set(v_step, '{url}', to_jsonb(v_step->>'blurredVideoUrl'));
          v_step := jsonb_set(v_step, '{protectedVideo}', 'true'::jsonb);
        else
          v_step := jsonb_set(v_step, '{url}', to_jsonb(coalesce(v_step->>'blurred','')));
        end if;
      end if;
    end if;
    if v_step->>'type' = 'album' then
      v_items := '[]'::jsonb;
      for v_item in select value from jsonb_array_elements(coalesce(v_step->'items','[]'::jsonb))
      loop
        v_blur := case when v_item->>'kind' = 'video'
                    then coalesce((v_step->>'blurVideo')::numeric,0)
                    else coalesce((v_step->>'blurPhoto')::numeric,0) end;
        if v_blur > 0 then
          if v_item->>'kind' = 'video' and coalesce(v_item->>'blurredVideoUrl','') <> '' then
            v_item := jsonb_set(v_item, '{poster}', to_jsonb(coalesce(v_item->>'blurred','')));
            v_item := jsonb_set(v_item, '{url}', to_jsonb(v_item->>'blurredVideoUrl'));
            v_item := jsonb_set(v_item, '{protectedVideo}', 'true'::jsonb);
          else
            v_item := jsonb_set(v_item, '{url}', to_jsonb(coalesce(v_item->>'blurred','')));
          end if;
        end if;
        v_items := v_items || (v_item - 'blurred' - 'blurredFor'
                               - 'blurredVideoUrl' - 'blurredVideoFor');
      end loop;
      v_step := jsonb_set(v_step, '{items}', v_items);
    end if;
    if v_step->>'type' = 'checkout' then
      -- pagador fixo é dado do servidor/editor: nunca vai ao visitante
      v_step := v_step - 'pixCode' - 'provider' - 'webhook' - 'returnUrl'
                       - 'payerName' - 'payerEmail' - 'payerDocument' - 'payerPhone';
    end if;
    v_steps := v_steps || (v_step - 'blurred' - 'blurredFor'
                           - 'blurredVideoUrl' - 'blurredVideoFor');
  end loop;
  return jsonb_set(p_data, '{steps}', v_steps);
end $$;

-- ---------- público ----------
create or replace function public.balao_get_public_flow(p_slug text)
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object('slug', slug, 'name', name, 'data', balao_sanitize_flow(data))
  from balao_flows where slug = p_slug and published;
$$;

create or replace function public.balao_log_event(
  p_slug text, p_session text, p_is_test boolean, p_type text,
  p_step_id text default null, p_step_type text default null, p_detail text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from balao_flows where slug = p_slug) then return; end if;
  insert into balao_events (flow_slug, session_id, is_test, type, step_id, step_type, detail)
  values (p_slug, left(coalesce(p_session,'?'),64), coalesce(p_is_test,false),
          left(p_type,48), left(p_step_id,64), left(p_step_type,32), left(p_detail,200));
end $$;

-- Checkout sem dados sensíveis do lead (28/12): a tela só mostra valor,
-- QR code e Pix copia e cola. As gateways exigem dados do pagador para
-- criar a cobrança (CloudPag: nome, e-mail, CPF/CNPJ válido e telefone;
-- CashinPay: nome/e-mail/telefone, documento recomendado; MasterFy:
-- nome/CPF/e-mail/telefone). Esses dados vêm fixos da etapa no editor
-- (payerName/payerEmail/payerDocument/payerPhone, removidos do fluxo
-- público pela sanitização) ou, em branco, são gerados aqui de forma
-- genérica e transparente, marcados com origem no pedido. p_customer
-- continua no parâmetro por compatibilidade e é ignorado: nada que o
-- navegador mande vira dado do pagador.
create or replace function public.balao_create_order(
  p_slug text, p_step_id text, p_bumps jsonb, p_customer jsonb,
  p_session text default null, p_admin_hash text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_flow balao_flows%rowtype; v_step jsonb; v_total integer; v_bumps jsonb := '[]'::jsonb;
  v_idx integer; v_bump jsonb; v_code text; v_chars text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_nome text; v_email text; v_doc text; v_tel text; v_origem text;
  v_d int[]; v_soma int; v_resto int; i int;
begin
  select * into v_flow from balao_flows where slug = p_slug;
  if not found then raise exception 'Projeto não encontrado'; end if;
  if not v_flow.published and not coalesce(verify_admin(p_admin_hash), false) then
    raise exception 'Projeto não publicado';
  end if;
  select value into v_step from jsonb_array_elements(v_flow.data->'steps')
   where value->>'type' = 'checkout' and value->>'id' = p_step_id limit 1;
  if v_step is null then raise exception 'Etapa de checkout não encontrada'; end if;
  -- Total recalculado no servidor a partir do fluxo salvo (nunca do navegador)
  v_total := round(coalesce((v_step->>'price')::numeric,0) * 100);
  for v_idx in select (value)::integer from jsonb_array_elements_text(coalesce(p_bumps,'[]'::jsonb))
  loop
    v_bump := (v_step->'bumps')->v_idx;
    if v_bump is not null then
      v_total := v_total + round(coalesce((v_bump->>'price')::numeric,0) * 100);
      v_bumps := v_bumps || jsonb_build_object('label', v_bump->>'label',
        'price_cents', round(coalesce((v_bump->>'price')::numeric,0) * 100));
    end if;
  end loop;
  if v_total < 500 then raise exception 'Valor mínimo do Pix é R$ 5,00'; end if;
  loop
    v_code := 'BAL-' || (select string_agg(substr(v_chars, 1 + floor(random()*length(v_chars))::int, 1), '')
                          from generate_series(1,6));
    exit when not exists (select 1 from balao_orders where code = v_code);
  end loop;
  -- Pagador: fixo do editor quando informado; senão genérico gerado.
  v_nome := trim(coalesce(v_step->>'payerName',''));
  v_email := trim(coalesce(v_step->>'payerEmail',''));
  v_doc := regexp_replace(coalesce(v_step->>'payerDocument',''), '\D', '', 'g');
  v_tel := regexp_replace(coalesce(v_step->>'payerPhone',''), '\D', '', 'g');
  v_origem := case when v_nome <> '' or v_email <> '' or v_doc <> '' or v_tel <> ''
                   then 'fixo_editor' else 'gerado_servidor' end;
  if length(v_nome) < 3 then v_nome := 'Cliente Balao'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    v_email := 'pedido.' || lower(v_code) || '@example.com';
  end if;
  if length(v_tel) not in (10,11) then v_tel := '11999999999'; end if;
  if length(v_doc) not in (11,14) then
    -- CPF genérico com dígitos verificadores válidos (a CloudPag exige
    -- documento válido); não é dado de pessoa informada pelo lead.
    loop
      v_d := array(select floor(random()*10)::int from generate_series(1,9));
      exit when not (v_d[1]=v_d[2] and v_d[2]=v_d[3] and v_d[3]=v_d[4]
                 and v_d[4]=v_d[5] and v_d[5]=v_d[6] and v_d[6]=v_d[7]
                 and v_d[7]=v_d[8] and v_d[8]=v_d[9]);
    end loop;
    v_soma := 0; for i in 1..9 loop v_soma := v_soma + v_d[i] * (11 - i); end loop;
    v_resto := (v_soma * 10) % 11; if v_resto = 10 then v_resto := 0; end if;
    v_d := v_d || v_resto;
    v_soma := 0; for i in 1..10 loop v_soma := v_soma + v_d[i] * (12 - i); end loop;
    v_resto := (v_soma * 10) % 11; if v_resto = 10 then v_resto := 0; end if;
    v_d := v_d || v_resto;
    v_doc := array_to_string(v_d, '');
  end if;
  insert into balao_orders (code, flow_slug, step_id, product, bumps, total_cents, customer, session_id)
  values (v_code, p_slug, p_step_id, coalesce(v_step->>'product','Produto'), v_bumps, v_total,
          jsonb_build_object('nome', v_nome, 'email', v_email, 'cpf', v_doc,
                             'telefone', v_tel, 'origem', v_origem),
          left(p_session,64));
  return jsonb_build_object('code', v_code, 'product', v_step->>'product',
                            'bumps', v_bumps, 'total_cents', v_total, 'status', 'aguardando_pagamento');
end $$;

create or replace function public.balao_get_order(p_code text)
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object('code', code, 'product', product, 'bumps', bumps,
    'total_cents', total_cents, 'status', status, 'paid_at', paid_at)
  from balao_orders where code = p_code;
$$;

-- ---------- admin (mesma senha/hash das lojas) ----------
create or replace function public.balao_list_flows(p_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(verify_admin(p_hash), false) then raise exception 'Senha inválida'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('slug', slug, 'name', name,
      'published', published, 'updated_at', updated_at) order by updated_at desc)
    from balao_flows), '[]'::jsonb);
end $$;

create or replace function public.balao_get_flow(p_hash text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v balao_flows%rowtype;
begin
  if not coalesce(verify_admin(p_hash), false) then raise exception 'Senha inválida'; end if;
  select * into v from balao_flows where slug = p_slug;
  if not found then return null; end if;
  return jsonb_build_object('slug', v.slug, 'name', v.name, 'published', v.published, 'data', v.data);
end $$;

create or replace function public.balao_save_flow(
  p_hash text, p_slug text, p_name text, p_data jsonb, p_published boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(verify_admin(p_hash), false) then raise exception 'Senha inválida'; end if;
  if p_slug !~ '^[a-z0-9][a-z0-9-]{1,60}$' then raise exception 'Endereço inválido (use letras minúsculas, números e hífen)'; end if;
  if jsonb_typeof(p_data->'steps') <> 'array' then raise exception 'Fluxo inválido: steps precisa ser lista'; end if;
  insert into balao_flows (slug, name, data, published, updated_at)
  values (p_slug, p_name, p_data, coalesce(p_published,false), now())
  on conflict (slug) do update
    set name = excluded.name, data = excluded.data,
        published = excluded.published, updated_at = now();
  return jsonb_build_object('slug', p_slug, 'published', coalesce(p_published,false));
end $$;

create or replace function public.balao_delete_flow(p_hash text, p_slug text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(verify_admin(p_hash), false) then raise exception 'Senha inválida'; end if;
  delete from balao_flows where slug = p_slug;
end $$;

create or replace function public.balao_funnel(p_hash text, p_slug text, p_is_test boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(verify_admin(p_hash), false) then raise exception 'Senha inválida'; end if;
  return jsonb_build_object(
    'sessions', (select count(distinct session_id) from balao_events
                  where flow_slug = p_slug and is_test = coalesce(p_is_test,false)),
    'rows', coalesce((select jsonb_agg(r order by r.first_at) from (
        select type, step_id, step_type, count(*) as total,
               count(distinct session_id) as sessions, min(created_at) as first_at
        from balao_events
        where flow_slug = p_slug and is_test = coalesce(p_is_test,false)
        group by type, step_id, step_type) r), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'total_cents', total_cents,
        'status', status, 'gateway', gateway, 'created_at', created_at, 'paid_at', paid_at)
        order by created_at desc)
      from (select * from balao_orders where flow_slug = p_slug order by created_at desc limit 50) o), '[]'::jsonb));
end $$;

-- ---------- interno (só Edge Functions, service_role) ----------
create or replace function public.balao_get_order_internal(p_code text)
returns jsonb language sql security definer set search_path = public as $$
  select to_jsonb(o) from balao_orders o where o.code = p_code;
$$;

create or replace function public.balao_save_cloudpag_attempt(
  p_code text, p_key text, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v balao_orders%rowtype;
begin
  update balao_orders set
    cloudpag_idempotency_key = coalesce(cloudpag_idempotency_key, p_key),
    cloudpag_request_body = coalesce(cloudpag_request_body, p_body)
  where code = p_code returning * into v;
  return jsonb_build_object('cloudpag_idempotency_key', v.cloudpag_idempotency_key,
                            'cloudpag_request_body', v.cloudpag_request_body);
end $$;

create or replace function public.balao_set_cloudpag_transaction(
  p_code text, p_tx_id text, p_status text, p_expiration timestamptz default null)
returns void language sql security definer set search_path = public as $$
  update balao_orders set cloudpag_transaction_id = coalesce(p_tx_id, cloudpag_transaction_id),
    cloudpag_status = p_status, pix_expiration = coalesce(p_expiration, pix_expiration),
    gateway = 'cloudpag'
  where code = p_code;
$$;

create or replace function public.balao_set_order_gateway(p_code text, p_gateway text)
returns void language sql security definer set search_path = public as $$
  update balao_orders set gateway = p_gateway where code = p_code;
$$;

create or replace function public.balao_mark_order_paid(p_code text)
returns void language sql security definer set search_path = public as $$
  update balao_orders set status = 'pagamento_aprovado', paid_at = coalesce(paid_at, now())
  where code = p_code and status = 'aguardando_pagamento';
$$;

create or replace function public.balao_mark_order_refunded(p_code text, p_kind text)
returns void language sql security definer set search_path = public as $$
  update balao_orders set status = p_kind where code = p_code;
$$;

-- ---------- permissões ----------
revoke execute on function public.balao_sanitize_flow(jsonb) from public, anon, authenticated;
revoke execute on function public.balao_get_order_internal(text) from public, anon, authenticated;
revoke execute on function public.balao_save_cloudpag_attempt(text,text,jsonb) from public, anon, authenticated;
revoke execute on function public.balao_set_cloudpag_transaction(text,text,text,timestamptz) from public, anon, authenticated;
revoke execute on function public.balao_set_order_gateway(text,text) from public, anon, authenticated;
revoke execute on function public.balao_mark_order_paid(text) from public, anon, authenticated;
revoke execute on function public.balao_mark_order_refunded(text,text) from public, anon, authenticated;
grant execute on function public.balao_get_public_flow(text) to anon, authenticated;
grant execute on function public.balao_log_event(text,text,boolean,text,text,text,text) to anon, authenticated;
grant execute on function public.balao_create_order(text,text,jsonb,jsonb,text,text) to anon, authenticated;
grant execute on function public.balao_get_order(text) to anon, authenticated;
grant execute on function public.balao_list_flows(text) to anon, authenticated;
grant execute on function public.balao_get_flow(text,text) to anon, authenticated;
grant execute on function public.balao_save_flow(text,text,text,jsonb,boolean) to anon, authenticated;
grant execute on function public.balao_delete_flow(text,text) to anon, authenticated;
grant execute on function public.balao_funnel(text,text,boolean) to anon, authenticated;
grant execute on function public.balao_sanitize_flow(jsonb) to service_role;
grant execute on function public.balao_get_order_internal(text) to service_role;
grant execute on function public.balao_save_cloudpag_attempt(text,text,jsonb) to service_role;
grant execute on function public.balao_set_cloudpag_transaction(text,text,text,timestamptz) to service_role;
grant execute on function public.balao_set_order_gateway(text,text) to service_role;
grant execute on function public.balao_mark_order_paid(text) to service_role;
grant execute on function public.balao_mark_order_refunded(text,text) to service_role;

-- ---------- mídia enviada do computador ----------
-- Bucket próprio do Balão para fotos/vídeos enviados pelo editor.
-- Escrita só pela Edge Function balao-media-upload (senha do admin,
-- service_role); leitura pelo link direto, como as fotos de avaliação
-- das lojas. O fluxo guarda só a URL. Mídia com blur>0 continua
-- protegida: a RPC pública entrega só a derivada borrada.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('balao-media', 'balao-media', true, 31457280,
        array['image/jpeg','image/png','image/webp','image/gif',
              'video/mp4','video/webm','video/quicktime','video/x-m4v'])
on conflict (id) do update
  set public = true, file_size_limit = 31457280,
      allowed_mime_types = excluded.allowed_mime_types;
