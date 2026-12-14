-- =====================================================================
-- Círculo Silencioso · Sugerencias, asistente de precios y salas de chat
--   * Sugerencias de los usuarios con respuesta del administrador
--   * Datos para el asistente de precios (nivel de cada video, estadísticas)
--     y etiqueta de marketing en los paquetes
--   * Salas de conversación y chat privado en tiempo real SIN historial:
--     los mensajes viajan por Supabase Realtime (broadcast) y no se guardan
--     en ninguna tabla de la app; los registros internos de Realtime se
--     borran al minuto.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Sugerencias
-- ---------------------------------------------------------------------
create table public.sugerencias (
  id             uuid primary key default gen_random_uuid(),
  usuario_id     uuid not null references public.perfiles (id) on delete cascade,
  categoria      text not null check (categoria in ('idea', 'mejora', 'error', 'contenido', 'otro')),
  mensaje        text not null check (char_length(mensaje) between 5 and 2000),
  estado         text not null default 'nueva' check (estado in ('nueva', 'revisando', 'planificada', 'resuelta', 'descartada')),
  respuesta      text,
  respondido_por uuid references public.perfiles (id) on delete set null,
  respondido_en  timestamptz,
  creado_en      timestamptz not null default now()
);
create index sugerencias_usuario_idx on public.sugerencias (usuario_id);
create index sugerencias_estado_idx on public.sugerencias (estado);
create index sugerencias_respondido_por_idx on public.sugerencias (respondido_por);
alter table public.sugerencias enable row level security;
create policy sugerencias_leer on public.sugerencias for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.es_admin()));
create policy sugerencias_crear on public.sugerencias for insert to authenticated
  with check (usuario_id = (select auth.uid()) and estado = 'nueva');
revoke all on public.sugerencias from anon;
revoke insert, update, delete on public.sugerencias from authenticated;
grant insert (usuario_id, categoria, mensaje) on public.sugerencias to authenticated;

-- Máximo 5 sugerencias por usuario al día (evita abusos)
create or replace function public.limitar_sugerencias()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.sugerencias where usuario_id = new.usuario_id and creado_en > now() - interval '1 day') >= 5 then
    raise exception 'Ya enviaste 5 sugerencias hoy. Gracias, vuelve mañana';
  end if;
  return new;
end $$;
revoke all on function public.limitar_sugerencias() from public, anon, authenticated;
create trigger limitar_sugerencias before insert on public.sugerencias
for each row execute function public.limitar_sugerencias();

-- Admin: cambiar estado y responder (el usuario recibe notificación)
create or replace function public.responder_sugerencia(p_id uuid, p_estado text, p_respuesta text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_usuario uuid; v_resp text := nullif(trim(coalesce(p_respuesta, '')), '');
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_estado not in ('nueva', 'revisando', 'planificada', 'resuelta', 'descartada') then raise exception 'Estado no válido'; end if;
  update public.sugerencias
     set estado = p_estado, respuesta = coalesce(v_resp, respuesta),
         respondido_por = case when v_resp is not null then auth.uid() else respondido_por end,
         respondido_en = case when v_resp is not null then now() else respondido_en end
   where id = p_id returning usuario_id into v_usuario;
  if v_usuario is null then raise exception 'Sugerencia no encontrada'; end if;
  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (v_usuario, 'Respondimos tu sugerencia',
          coalesce(v_resp, 'Su estado ahora es: ' || case p_estado when 'revisando' then 'en revisión' when 'planificada' then 'planificada'
            when 'resuelta' then 'resuelta' when 'descartada' then 'descartada' else 'recibida' end));
end $$;

-- ---------------------------------------------------------------------
-- 2. Asistente de precios y paquetes
-- ---------------------------------------------------------------------
alter table public.paquetes add column etiqueta text;  -- ej. "Más elegido", "Mejor valor"
alter table public.videos add column nivel_profundidad smallint check (nivel_profundidad between 1 and 4);
alter table public.videos add column nivel_valor smallint check (nivel_valor between 1 and 3);

-- Estadísticas por video para estimar el interés del público
create or replace function public.admin_estadisticas_videos()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  return coalesce((select jsonb_agg(x order by x.tema, x.orden) from (
    select v.id, v.titulo, v.orden, v.activo, v.costo_tokens, v.duracion_seg, v.nivel_profundidad, v.nivel_valor,
           t.id as tema_id, t.nombre as tema, t.tipo,
           (select count(*) from public.accesos a where a.video_id = v.id and a.creado_en > now() - interval '30 days') as desbloqueos_30d,
           (select count(*) from public.accesos a where a.video_id = v.id) as desbloqueos,
           (select count(*) from public.progreso p where p.video_id = v.id) as reproducciones,
           (select count(*) from public.progreso p where p.video_id = v.id and p.completado) as completados
      from public.videos v join public.temas t on t.id = v.tema_id) x), '[]');
end $$;

-- ---------------------------------------------------------------------
-- 3. Salas de conversación
-- ---------------------------------------------------------------------
alter table public.perfiles add column chat_bloqueado boolean not null default false;

create table public.salas (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null,
  descripcion text,
  es_general  boolean not null default false,
  activo      boolean not null default true,
  orden       integer not null default 0,
  creado_en   timestamptz not null default now()
);
create unique index salas_una_general on public.salas (es_general) where es_general;
insert into public.salas (nombre, descripcion, es_general, orden)
values ('Sala general', 'Conversa con toda la comunidad.', true, 0);
alter table public.salas enable row level security;
create policy salas_leer on public.salas for select to authenticated
  using (activo or (select public.es_admin()));
create policy salas_admin_crear on public.salas for insert to authenticated
  with check ((select public.es_admin()) and not es_general);
create policy salas_admin_editar on public.salas for update to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));
create policy salas_admin_borrar on public.salas for delete to authenticated
  using ((select public.es_admin()) and not es_general);
revoke all on public.salas from anon;

-- Quién está conectado en cada sala (no guarda mensajes). La "clave" es
-- lo único que ven los demás: así un usuario anónimo no revela su cuenta.
create table public.chat_sesiones (
  clave        text primary key default replace(gen_random_uuid()::text, '-', ''),
  usuario_id   uuid not null references public.perfiles (id) on delete cascade,
  sala_id      uuid not null references public.salas (id) on delete cascade,
  alias        text not null,
  anonimo      boolean not null,
  ultimo_visto timestamptz not null default now(),
  ultimo_envio timestamptz,
  creado_en    timestamptz not null default now()
);
create index chat_sesiones_sala_idx on public.chat_sesiones (sala_id, ultimo_visto);
create index chat_sesiones_usuario_idx on public.chat_sesiones (usuario_id);
alter table public.chat_sesiones enable row level security;
revoke all on public.chat_sesiones from anon, authenticated;

-- Chats privados: solo se abren si el invitado acepta
create table public.chat_privados (
  id             uuid primary key default gen_random_uuid(),
  de_usuario     uuid not null references public.perfiles (id) on delete cascade,
  para_usuario   uuid not null references public.perfiles (id) on delete cascade,
  de_alias       text not null,
  para_alias     text not null,
  estado         text not null default 'pendiente' check (estado in ('pendiente', 'aceptada', 'rechazada', 'cerrada')),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (de_usuario <> para_usuario)
);
create index chat_privados_de_idx on public.chat_privados (de_usuario);
create index chat_privados_para_idx on public.chat_privados (para_usuario, estado);
alter table public.chat_privados enable row level security;
revoke all on public.chat_privados from anon, authenticated;

-- ¿Puede el usuario escuchar este canal de Realtime?
--   sala:<id>      sala activa
--   usuario:<uid>  su buzón personal (invitaciones)
--   privado:<id>   chat privado aceptado del que es parte
create or replace function public.chat_permitido(p_topic text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or p_topic is null then return false; end if;
  if exists (select 1 from public.perfiles where id = v_uid and (chat_bloqueado or not activo)) then return false; end if;
  if p_topic = 'usuario:' || v_uid then return true; end if;
  if p_topic like 'sala:%' then
    return exists (select 1 from public.salas where id::text = substr(p_topic, 6) and activo);
  end if;
  if p_topic like 'privado:%' then
    return exists (select 1 from public.chat_privados where id::text = substr(p_topic, 9)
                    and estado = 'aceptada' and v_uid in (de_usuario, para_usuario));
  end if;
  return false;
end $$;
revoke all on function public.chat_permitido(text) from public, anon;
grant execute on function public.chat_permitido(text) to authenticated;

-- Solo escuchar: nadie puede emitir directo al canal; los mensajes pasan por
-- las funciones de abajo, que validan quién escribe y con qué nombre.
create policy chat_escuchar on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast' and public.chat_permitido((select realtime.topic())));

-- Borra los registros internos de Realtime de los chats (sin historial)
create or replace function public.chat_limpiar()
returns void language sql security definer set search_path = '' as $$
  delete from realtime.messages
   where inserted_at < now() - interval '1 minute'
     and (topic like 'sala:%' or topic like 'privado:%' or topic like 'usuario:%');
  delete from public.chat_sesiones where ultimo_visto < now() - interval '3 minutes';
  update public.chat_privados set estado = 'cerrada', actualizado_en = now()
   where estado in ('pendiente', 'aceptada') and actualizado_en < now() - interval '12 hours';
$$;
revoke all on function public.chat_limpiar() from public, anon, authenticated;

create or replace function public.chat_puede_usar()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if exists (select 1 from public.perfiles where id = auth.uid() and (chat_bloqueado or not activo)) then
    raise exception 'Tu acceso a las salas de conversación está suspendido';
  end if;
end $$;
revoke all on function public.chat_puede_usar() from public, anon, authenticated;

-- Entrar a una sala con nombre o en modo anónimo
create or replace function public.entrar_sala(p_sala uuid, p_anonimo boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_alias text; v_clave text;
begin
  perform public.chat_puede_usar();
  if not exists (select 1 from public.salas where id = p_sala and activo) then raise exception 'Sala no disponible'; end if;
  perform public.chat_limpiar();
  delete from public.chat_sesiones where usuario_id = v_uid and sala_id = p_sala;
  if p_anonimo then
    v_alias := 'Anónimo ' || upper(substr(md5(random()::text), 1, 4));
  else
    select coalesce(nullif(trim(nombre), ''), split_part(correo, '@', 1)) into v_alias from public.perfiles where id = v_uid;
  end if;
  insert into public.chat_sesiones (usuario_id, sala_id, alias, anonimo)
  values (v_uid, p_sala, v_alias, coalesce(p_anonimo, false)) returning clave into v_clave;
  perform realtime.send(jsonb_build_object('tipo', 'entrada', 'alias', v_alias, 'clave', v_clave), 'presencia', 'sala:' || p_sala, true);
  return jsonb_build_object('clave', v_clave, 'alias', v_alias);
end $$;

-- Sigo conectado (la app lo llama cada 25 s)
create or replace function public.latido_sala(p_clave text)
returns boolean language sql security definer set search_path = '' as $$
  update public.chat_sesiones set ultimo_visto = now() where clave = p_clave and usuario_id = auth.uid() returning true;
$$;

create or replace function public.salir_sala(p_clave text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.chat_sesiones;
begin
  delete from public.chat_sesiones where clave = p_clave and usuario_id = auth.uid() returning * into s;
  if found then
    perform realtime.send(jsonb_build_object('tipo', 'salida', 'alias', s.alias, 'clave', s.clave), 'presencia', 'sala:' || s.sala_id, true);
  end if;
end $$;

-- Personas conectadas en la sala (el admin ve además el nombre real)
create or replace function public.miembros_sala(p_sala uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_admin boolean := public.es_admin();
begin
  if not v_admin and not exists (select 1 from public.chat_sesiones where sala_id = p_sala and usuario_id = auth.uid()) then
    raise exception 'Entra a la sala primero';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'clave', s.clave, 'alias', s.alias, 'yo', s.usuario_id = auth.uid(),
      'real', case when v_admin then coalesce(p.nombre, p.correo) end) order by s.creado_en)
    from public.chat_sesiones s join public.perfiles p on p.id = s.usuario_id
   where s.sala_id = p_sala and s.ultimo_visto > now() - interval '70 seconds'), '[]');
end $$;

-- Enviar un mensaje a la sala (no se guarda)
create or replace function public.enviar_mensaje(p_clave text, p_texto text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.chat_sesiones; v_texto text := trim(coalesce(p_texto, ''));
begin
  perform public.chat_puede_usar();
  select * into s from public.chat_sesiones where clave = p_clave and usuario_id = auth.uid() for update;
  if not found then raise exception 'Vuelve a entrar a la sala'; end if;
  if v_texto = '' then return; end if;
  if char_length(v_texto) > 500 then raise exception 'El mensaje es muy largo (máximo 500 caracteres)'; end if;
  if s.ultimo_envio > now() - interval '1 second' then raise exception 'Espera un momento antes de enviar otro mensaje'; end if;
  update public.chat_sesiones set ultimo_envio = now(), ultimo_visto = now() where clave = p_clave;
  perform realtime.send(jsonb_build_object('clave', s.clave, 'alias', s.alias, 'texto', v_texto, 'en', now()),
                        'mensaje', 'sala:' || s.sala_id, true);
  perform public.chat_limpiar();
end $$;

-- Invitar a alguien de la sala a un chat privado
create or replace function public.invitar_privado(p_mi_clave text, p_clave_destino text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare yo public.chat_sesiones; otro public.chat_sesiones; v_id uuid;
begin
  perform public.chat_puede_usar();
  select * into yo from public.chat_sesiones where clave = p_mi_clave and usuario_id = auth.uid();
  if not found then raise exception 'Vuelve a entrar a la sala'; end if;
  select * into otro from public.chat_sesiones where clave = p_clave_destino and sala_id = yo.sala_id
     and ultimo_visto > now() - interval '70 seconds';
  if not found then raise exception 'Esa persona ya no está en la sala'; end if;
  if otro.usuario_id = yo.usuario_id then raise exception 'No puedes invitarte a ti mismo'; end if;
  if exists (select 1 from public.perfiles where id = otro.usuario_id and chat_bloqueado) then raise exception 'Esa persona no puede recibir invitaciones'; end if;
  if exists (select 1 from public.chat_privados where de_usuario = yo.usuario_id and para_usuario = otro.usuario_id
              and estado = 'pendiente' and actualizado_en > now() - interval '12 hours') then
    raise exception 'Ya le enviaste una invitación: espera su respuesta';
  end if;
  insert into public.chat_privados (de_usuario, para_usuario, de_alias, para_alias)
  values (yo.usuario_id, otro.usuario_id, yo.alias, otro.alias) returning id into v_id;
  perform realtime.send(jsonb_build_object('id', v_id, 'de_alias', yo.alias), 'invitacion', 'usuario:' || otro.usuario_id, true);
  return v_id;
end $$;

-- Invitaciones que recibí y aún no respondo (por si llegaron con la app cerrada)
create or replace function public.mis_invitaciones()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'de_alias', de_alias, 'creado_en', creado_en) order by creado_en desc), '[]')
    from public.chat_privados
   where para_usuario = auth.uid() and estado = 'pendiente' and actualizado_en > now() - interval '12 hours';
$$;

create or replace function public.responder_invitacion(p_id uuid, p_acepta boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.chat_privados;
begin
  perform public.chat_puede_usar();
  update public.chat_privados set estado = case when p_acepta then 'aceptada' else 'rechazada' end, actualizado_en = now()
   where id = p_id and para_usuario = auth.uid() and estado = 'pendiente' and actualizado_en > now() - interval '12 hours'
  returning * into c;
  if not found then raise exception 'La invitación ya no está disponible'; end if;
  perform realtime.send(jsonb_build_object('id', c.id, 'acepta', p_acepta, 'alias', c.para_alias), 'respuesta', 'usuario:' || c.de_usuario, true);
  return jsonb_build_object('id', c.id, 'acepta', p_acepta);
end $$;

-- Datos de un chat privado para quien es parte de él
create or replace function public.ver_privado(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.chat_privados;
begin
  select * into c from public.chat_privados where id = p_id and auth.uid() in (de_usuario, para_usuario);
  if not found then raise exception 'Chat no disponible'; end if;
  return jsonb_build_object('id', c.id, 'estado', c.estado,
    'lado', case when c.de_usuario = auth.uid() then 'de' else 'para' end,
    'yo', case when c.de_usuario = auth.uid() then c.de_alias else c.para_alias end,
    'otro', case when c.de_usuario = auth.uid() then c.para_alias else c.de_alias end);
end $$;

create or replace function public.enviar_privado(p_id uuid, p_texto text)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.chat_privados; v_texto text := trim(coalesce(p_texto, ''));
begin
  perform public.chat_puede_usar();
  select * into c from public.chat_privados where id = p_id and auth.uid() in (de_usuario, para_usuario) for update;
  if not found or c.estado <> 'aceptada' then raise exception 'Este chat ya terminó'; end if;
  if v_texto = '' then return; end if;
  if char_length(v_texto) > 1000 then raise exception 'El mensaje es muy largo (máximo 1000 caracteres)'; end if;
  update public.chat_privados set actualizado_en = now() where id = p_id;
  perform realtime.send(jsonb_build_object('lado', case when c.de_usuario = auth.uid() then 'de' else 'para' end,
                                           'texto', v_texto, 'en', now()), 'mensaje', 'privado:' || p_id, true);
  perform public.chat_limpiar();
end $$;

create or replace function public.cerrar_privado(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.chat_privados;
begin
  update public.chat_privados set estado = 'cerrada', actualizado_en = now()
   where id = p_id and auth.uid() in (de_usuario, para_usuario) and estado in ('pendiente', 'aceptada')
  returning * into c;
  if found then
    perform realtime.send(jsonb_build_object('tipo', 'cerrado'), 'cerrado', 'privado:' || p_id, true);
  end if;
end $$;

-- Admin: suspender o devolver el acceso al chat (por clave de la sala o por usuario)
create or replace function public.admin_bloquear_chat(p_bloquear boolean, p_clave text default null, p_usuario uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := p_usuario; v_nombre text; s record;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if v_uid is null then select usuario_id into v_uid from public.chat_sesiones where clave = p_clave; end if;
  if v_uid is null then raise exception 'Usuario no encontrado'; end if;
  if v_uid = auth.uid() then raise exception 'No puedes bloquearte a ti mismo'; end if;
  update public.perfiles set chat_bloqueado = p_bloquear where id = v_uid returning coalesce(nombre, correo) into v_nombre;
  if p_bloquear then
    for s in delete from public.chat_sesiones where usuario_id = v_uid returning sala_id, alias, clave loop
      perform realtime.send(jsonb_build_object('tipo', 'salida', 'alias', s.alias, 'clave', s.clave), 'presencia', 'sala:' || s.sala_id, true);
    end loop;
    update public.chat_privados set estado = 'cerrada', actualizado_en = now()
     where v_uid in (de_usuario, para_usuario) and estado in ('pendiente', 'aceptada');
    insert into public.notificaciones (usuario_id, titulo, cuerpo)
    values (v_uid, 'Acceso al chat suspendido', 'El administrador suspendió tu acceso a las salas de conversación.');
  end if;
  return v_nombre;
end $$;

-- Resumen del panel: sugerencias nuevas
create or replace function public.admin_resumen()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  return jsonb_build_object(
    'recargas_pendientes', (select count(*) from public.recargas where estado = 'pendiente'),
    'evaluaciones_pendientes', (select count(*) from public.entregas where estado = 'pendiente'),
    'sugerencias_nuevas',  (select count(*) from public.sugerencias where estado = 'nueva'),
    'usuarios',            (select count(*) from public.perfiles),
    'usuarios_nuevos_7d',  (select count(*) from public.perfiles where creado_en > now() - interval '7 days'),
    'temas',               (select count(*) from public.temas where activo),
    'videos',              (select count(*) from public.videos where activo),
    'videos_sin_enlace',   (select count(*) from public.videos v where v.activo
                              and not exists (select 1 from public.videos_telegram t where t.video_id = v.id)),
    'metodos_pago',        (select count(*) from public.metodos_pago where activo),
    'conectados_chat',     (select count(distinct usuario_id) from public.chat_sesiones where ultimo_visto > now() - interval '70 seconds'),
    'tokens_acreditados',  (select coalesce(sum(cantidad), 0) from public.movimientos where tipo = 'recarga'),
    'tokens_consumidos',   (select coalesce(-sum(cantidad), 0) from public.movimientos where tipo = 'consumo'),
    'desbloqueos',         (select count(*) from public.accesos)
  );
end $$;

revoke all on function public.responder_sugerencia(uuid, text, text), public.admin_estadisticas_videos(),
  public.entrar_sala(uuid, boolean), public.latido_sala(text), public.salir_sala(text), public.miembros_sala(uuid),
  public.enviar_mensaje(text, text), public.invitar_privado(text, text), public.mis_invitaciones(),
  public.responder_invitacion(uuid, boolean), public.ver_privado(uuid), public.enviar_privado(uuid, text),
  public.cerrar_privado(uuid), public.admin_bloquear_chat(boolean, text, uuid) from public, anon;
grant execute on function public.responder_sugerencia(uuid, text, text), public.admin_estadisticas_videos(),
  public.entrar_sala(uuid, boolean), public.latido_sala(text), public.salir_sala(text), public.miembros_sala(uuid),
  public.enviar_mensaje(text, text), public.invitar_privado(text, text), public.mis_invitaciones(),
  public.responder_invitacion(uuid, boolean), public.ver_privado(uuid), public.enviar_privado(uuid, text),
  public.cerrar_privado(uuid), public.admin_bloquear_chat(boolean, text, uuid) to authenticated;

-- Presencia en el chat privado (saber si la otra persona está conectada).
-- Solo "presence" y solo en chats privados aceptados: los mensajes siguen
-- pasando únicamente por enviar_privado / enviar_mensaje.
create policy chat_presencia_privado on realtime.messages for insert to authenticated
  with check (realtime.messages.extension = 'presence'
              and (select realtime.topic()) like 'privado:%'
              and public.chat_permitido((select realtime.topic())));
