-- =====================================================================
-- CONTROLE DE MÍDIA NO SUPABASE · rodar uma vez só
-- Mesmo projeto do Painel de OS, do Estoque, do Patrimônio e do BusaoEasy.
-- Cole tudo no SQL Editor do Supabase e clique em Run.
-- Não mexe em nada que já existe: só acrescenta a coluna "midia" na tabela
-- usuarios e cria a tabela das campanhas.
-- =====================================================================

-- 1) Acesso de cada pessoa ao Controle de Mídia (vazio = sem acesso)
--    vendedor | opec | adm | diretoria
alter table public.usuarios add column if not exists midia text;

-- 2) Quem é quem no Controle de Mídia (lido do login)
create or replace function public.mid_perfil() returns text
language sql stable security definer set search_path = public as $$
  select lower(nullif(trim(u.midia), ''))
    from public.usuarios u
   where u.id::text = auth.uid()::text and coalesce(u.ativo, true)
   limit 1;
$$;
create or replace function public.mid_pode_ler() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mid_perfil() in ('vendedor','opec','adm','diretoria'), false);
$$;
create or replace function public.mid_pode_editar() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mid_perfil() in ('vendedor','opec','adm'), false);
$$;

-- 3) As campanhas (cada campanha inteira fica guardada em "dados")
create table if not exists public.midia_campanhas (
  id text primary key,
  dados jsonb not null default '{}'::jsonb,
  excluida boolean not null default false,
  atualizado_por text,
  atualizado_em timestamptz not null default now()
);
create index if not exists midia_camp_alterado on public.midia_campanhas (atualizado_em);

-- 4) Data da última alteração, sozinha; e excluir é só para OPEC e ADM
create or replace function public.mid_antes_de_gravar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.atualizado_em := now();
  if new.excluida and (tg_op = 'INSERT' or not old.excluida)
     and coalesce(public.mid_perfil() in ('opec','adm'), false) = false then
    raise exception 'Só OPEC e ADM excluem campanhas';
  end if;
  return new;
end; $$;
drop trigger if exists midia_campanhas_gravar on public.midia_campanhas;
create trigger midia_campanhas_gravar before insert or update on public.midia_campanhas
  for each row execute function public.mid_antes_de_gravar();

-- 5) Regras: todos os 4 acessos leem; Vendedor, OPEC e ADM gravam; Diretoria só consulta.
--    Ninguém apaga a linha de verdade: excluir só marca "excluida".
alter table public.midia_campanhas enable row level security;
drop policy if exists midia_ler on public.midia_campanhas;
drop policy if exists midia_incluir on public.midia_campanhas;
drop policy if exists midia_alterar on public.midia_campanhas;
create policy midia_ler on public.midia_campanhas for select to authenticated using (public.mid_pode_ler());
create policy midia_incluir on public.midia_campanhas for insert to authenticated with check (public.mid_pode_editar());
create policy midia_alterar on public.midia_campanhas for update to authenticated using (public.mid_pode_editar()) with check (public.mid_pode_editar());

grant select, insert, update on public.midia_campanhas to authenticated;
grant execute on function public.mid_perfil(), public.mid_pode_ler(), public.mid_pode_editar() to authenticated;

-- =====================================================================
-- COMO DAR ACESSO A ALGUÉM (depois de rodar o de cima)
-- Na tabela usuarios, preencha a coluna "midia" da pessoa com:
--   vendedor  · opec  · adm  · diretoria
-- Exemplo (troque o e-mail):
--   update public.usuarios set midia = 'opec' where email = 'fulano@vtmmidia.com.br';
-- Quem ainda não tem login nos sistemas precisa primeiro ser criado em
-- Authentication > Users e entrar na tabela usuarios, como nos outros sistemas.
-- =====================================================================
