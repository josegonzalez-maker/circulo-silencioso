-- =====================================================================
-- Círculo Silencioso · Funciones del panel de administrador
-- =====================================================================

-- Cambiar rol (usuario/admin) y estado (activo/inactivo) de un usuario
create or replace function public.admin_actualizar_usuario(p_usuario uuid, p_rol text, p_activo boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_rol not in ('usuario', 'admin') then raise exception 'Rol no válido'; end if;
  if p_usuario = auth.uid() and (p_rol <> 'admin' or not p_activo) then
    raise exception 'No puedes quitarte el rol de administrador ni desactivar tu propia cuenta';
  end if;
  update public.perfiles set rol = p_rol, activo = p_activo where id = p_usuario;
  if not found then raise exception 'Usuario no encontrado'; end if;
end $$;

-- Cifras para la pantalla principal del panel
create or replace function public.admin_resumen()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  return jsonb_build_object(
    'recargas_pendientes', (select count(*) from public.recargas where estado = 'pendiente'),
    'usuarios',            (select count(*) from public.perfiles),
    'usuarios_nuevos_7d',  (select count(*) from public.perfiles where creado_en > now() - interval '7 days'),
    'temas',               (select count(*) from public.temas where activo),
    'videos',              (select count(*) from public.videos where activo),
    'videos_sin_enlace',   (select count(*) from public.videos v where v.activo
                              and not exists (select 1 from public.videos_telegram t where t.video_id = v.id)),
    'tokens_acreditados',  (select coalesce(sum(cantidad), 0) from public.movimientos where tipo = 'recarga'),
    'tokens_consumidos',   (select coalesce(-sum(cantidad), 0) from public.movimientos where tipo = 'consumo'),
    'desbloqueos',         (select count(*) from public.accesos)
  );
end $$;

revoke all on function public.admin_actualizar_usuario(uuid, text, boolean), public.admin_resumen() from public, anon;
grant execute on function public.admin_actualizar_usuario(uuid, text, boolean), public.admin_resumen() to authenticated;

-- Enlace del video en Telegram: canal privado (id numérico) o público (@usuario)
alter table public.videos_telegram alter column telegram_chat_id drop not null;
alter table public.videos_telegram add column telegram_canal text;
alter table public.videos_telegram add column enlace text;
alter table public.videos_telegram add constraint videos_telegram_chat_o_canal
  check (telegram_chat_id is not null or telegram_canal is not null);
