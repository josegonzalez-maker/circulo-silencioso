-- =====================================================================
-- Círculo Silencioso · Recargas del usuario, notificaciones y video
-- =====================================================================

-- Validar un código de promoción (las promociones con código no son
-- visibles para los usuarios; esta función solo revela la que coincide)
create or replace function public.validar_promocion(p_codigo text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.promociones; v_creado timestamptz; v_dias integer;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  select * into p from public.promociones
   where codigo = upper(trim(p_codigo)) and activo
     and (inicia_en is null or inicia_en <= now())
     and (termina_en is null or termina_en >= now());
  if not found then return jsonb_build_object('ok', false, 'motivo', 'Código no válido o vencido'); end if;
  if p.solo_nuevos then
    select creado_en into v_creado from public.perfiles where id = auth.uid();
    select dias_usuario_nuevo into v_dias from public.configuracion where id = 1;
    if v_creado < now() - make_interval(days => coalesce(v_dias, 0)) then
      return jsonb_build_object('ok', false, 'motivo', 'Este código es solo para usuarios nuevos');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'id', p.id, 'nombre', p.nombre, 'tipo', p.tipo, 'valor', p.valor);
end $$;
revoke all on function public.validar_promocion(text) from public, anon;
grant execute on function public.validar_promocion(text) to authenticated;

-- Las recargas solo pueden usar paquetes activos (evita manipular el paquete)
create or replace function public.validar_recarga()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.paquete_id is not null and not exists (select 1 from public.paquetes where id = new.paquete_id and activo) then
    raise exception 'El paquete no está disponible';
  end if;
  if new.comprobante_path is not null and split_part(new.comprobante_path, '/', 1) <> new.usuario_id::text then
    raise exception 'Comprobante no válido';
  end if;
  return new;
end $$;
revoke all on function public.validar_recarga() from public, anon, authenticated;
create trigger validar_recarga before insert on public.recargas
for each row execute function public.validar_recarga();

-- Notificaciones en tiempo real
alter publication supabase_realtime add table public.notificaciones;

-- Datos internos del servidor (sesión de Telegram). Sin políticas: solo la
-- service role (Edge Functions) puede leer y escribir.
create table public.sistema_kv (
  clave          text primary key,
  valor          text not null,
  actualizado_en timestamptz not null default now()
);
alter table public.sistema_kv enable row level security;
revoke all on public.sistema_kv from anon, authenticated;
