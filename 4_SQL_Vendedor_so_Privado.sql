-- =====================================================================
-- CONTROLE DE MÍDIA · VENDEDOR SÓ VÊ CLIENTE PRIVADO · rodar uma vez só
-- Campanha de Prefeitura ou Estado some para o Vendedor (lista, dashboard,
-- disponibilidade), e ele só consegue gravar campanha de cliente Privado.
-- OPEC, ADM e Diretoria continuam vendo tudo.
-- Campanha sem "Tipo de cliente" conta como Privado.
-- =====================================================================

create or replace function public.mid_ve_campanha(p_dados jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  select case public.mid_perfil()
           when 'vendedor' then coalesce(nullif(p_dados->>'tipoCliente', ''), 'PRIVADO') = 'PRIVADO'
           when 'opec' then true
           when 'adm' then true
           when 'diretoria' then true
           else false
         end;
$$;
grant execute on function public.mid_ve_campanha(jsonb) to authenticated;

drop policy if exists midia_ler on public.midia_campanhas;
drop policy if exists midia_incluir on public.midia_campanhas;
drop policy if exists midia_alterar on public.midia_campanhas;
create policy midia_ler on public.midia_campanhas for select to authenticated
  using (public.mid_ve_campanha(dados));
create policy midia_incluir on public.midia_campanhas for insert to authenticated
  with check (public.mid_pode_editar() and public.mid_ve_campanha(dados));
create policy midia_alterar on public.midia_campanhas for update to authenticated
  using (public.mid_pode_editar() and public.mid_ve_campanha(dados))
  with check (public.mid_pode_editar() and public.mid_ve_campanha(dados));
