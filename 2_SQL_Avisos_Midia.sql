-- =====================================================================
-- CONTROLE DE MÍDIA · AVISOS (e-mail e celular) · rodar uma vez só
-- Todo dia às 8h o carteiro (Apps Script da conta operacao@, o mesmo do
-- Painel de OS) avisa as campanhas que saem do ar no dia seguinte.
-- Não mexe nas campanhas nem nas tabelas dos outros sistemas.
-- =====================================================================

-- 1) E-mails que recebem o aviso (só o ADM cadastra, vê e tira)
create table if not exists public.midia_avisos_emails (
  email text primary key,
  nome text,
  criado_por text,
  criado_em timestamptz not null default now()
);
alter table public.midia_avisos_emails enable row level security;
drop policy if exists midia_avisos_adm on public.midia_avisos_emails;
create policy midia_avisos_adm on public.midia_avisos_emails for all to authenticated
  using (public.mid_perfil() = 'adm') with check (public.mid_perfil() = 'adm');
grant select, insert, update, delete on public.midia_avisos_emails to authenticated;

-- 2) Celulares que ativaram o aviso (cada pessoa liga no próprio aparelho)
create table if not exists public.midia_push (
  token text primary key,
  usuario_id text,
  nome text,
  perfil text,
  aparelho text,
  atualizado_em timestamptz not null default now()
);
alter table public.midia_push enable row level security;   -- sem leitura direta: só pelas funções abaixo

create or replace function public.mid_registrar_push(p_token text, p_aparelho text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_nome text;
begin
  if not public.mid_pode_ler() then
    return jsonb_build_object('ok', false, 'error', 'Este login não tem acesso ao Controle de Mídia.');
  end if;
  if coalesce(length(p_token), 0) < 20 or length(p_token) > 4096 then
    return jsonb_build_object('ok', false, 'error', 'Registro do celular inválido.');
  end if;
  select nome into v_nome from public.usuarios where id::text = auth.uid()::text;
  insert into public.midia_push (token, usuario_id, nome, perfil, aparelho)
  values (p_token, auth.uid()::text, v_nome, public.mid_perfil(), left(coalesce(p_aparelho, ''), 200))
  on conflict (token) do update
    set usuario_id = excluded.usuario_id, nome = excluded.nome, perfil = excluded.perfil,
        aparelho = excluded.aparelho, atualizado_em = now();
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.mid_push_desligar(p_token text)
returns jsonb language sql security definer set search_path = public as $$
  delete from public.midia_push where token = p_token;
  select jsonb_build_object('ok', true);
$$;

-- quantos celulares estão com o aviso ligado (para a tela do ADM)
create or replace function public.mid_push_total()
returns integer language sql stable security definer set search_path = public as $$
  select case when public.mid_perfil() = 'adm' then (select count(*)::int from public.midia_push) else null end;
$$;

-- 3) O que o carteiro precisa, de uma vez: campanhas que saem do ar amanhã,
--    os e-mails e os celulares. Só o login do carteiro (perfil admin do
--    Painel de OS) ou um ADM do Controle de Mídia consegue chamar.
create or replace function public.mid_carteiro(p_dias integer default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_dia text;
begin
  if not (exists (select 1 from public.usuarios
                   where id::text = auth.uid()::text and perfil = 'admin' and coalesce(ativo, false))
          or public.mid_perfil() = 'adm') then
    return jsonb_build_object('ok', false, 'error', 'Sem permissão.');
  end if;
  v_dia := to_char((now() at time zone 'America/Manaus')::date + coalesce(p_dias, 1), 'YYYY-MM-DD');
  return jsonb_build_object(
    'ok', true,
    'dia', v_dia,
    'campanhas', coalesce((select jsonb_agg(c.dados || jsonb_build_object('id', c.id) order by c.dados->>'cliente')
                             from public.midia_campanhas c
                            where not c.excluida and c.dados->>'fim' = v_dia), '[]'::jsonb),
    'emails', coalesce((select jsonb_agg(e.email) from public.midia_avisos_emails e), '[]'::jsonb),
    'tokens', coalesce((select jsonb_agg(p.token) from public.midia_push p), '[]'::jsonb)
  );
end; $$;

create or replace function public.mid_push_remover(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from public.midia_push where token = p_token
    and (exists (select 1 from public.usuarios where id::text = auth.uid()::text and perfil = 'admin' and coalesce(ativo, false))
         or public.mid_perfil() = 'adm');
$$;

revoke all on function public.mid_registrar_push(text, text), public.mid_push_desligar(text),
  public.mid_push_total(), public.mid_carteiro(integer), public.mid_push_remover(text) from public;
grant execute on function public.mid_registrar_push(text, text), public.mid_push_desligar(text),
  public.mid_push_total(), public.mid_carteiro(integer), public.mid_push_remover(text) to authenticated;
