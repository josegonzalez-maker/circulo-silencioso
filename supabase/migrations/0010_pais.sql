-- 0.8.0 · País del usuario (código ISO de 2 letras; la app muestra nombre y bandera)
alter table public.perfiles add column pais text check (pais ~ '^[A-Z]{2}$');
grant update (pais) on public.perfiles to authenticated;
create index perfiles_pais_idx on public.perfiles (pais);
