-- 0.8.0: novedades por pestaña (contenido sin ver según el nivel) y mensajes privados persistentes

-- ============================================================ novedades
create table public.contenido_visto (
  usuario_id uuid not null references public.perfiles (id) on delete cascade,
  video_id   uuid not null references public.videos (id) on delete cascade,
  visto_en   timestamptz not null default now(),
  primary key (usuario_id, video_id)
);
create index contenido_visto_video_idx on public.contenido_visto (video_id);
alter table public.contenido_visto enable row level security;
create policy contenido_visto_propio on public.contenido_visto for select to authenticated
  using (usuario_id = (select auth.uid()));
revoke all on public.contenido_visto from anon;
revoke insert, update, delete on public.contenido_visto from authenticated;

-- El usuario abrió la ficha de un video: deja de contar como novedad
create or replace function public.marcar_visto(p_video uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.contenido_visto (usuario_id, video_id)
  select auth.uid(), v.id from public.videos v where v.id = p_video and auth.uid() is not null
  on conflict do nothing;
$$;

-- Contenido nuevo sin ver, por tipo y por tema, respetando el nivel del usuario
create or replace function public.novedades()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); p public.perfiles; v_res jsonb;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  select * into p from public.perfiles where id = v_uid;
  if not found or not p.activo then
    return jsonb_build_object('tema', 0, 'taller', 0, 'curso', 0, 'evaluaciones', 0, 'por_tema', '{}'::jsonb, 'videos', '[]'::jsonb);
  end if;
  with nuevos as (
    select v.id, v.tema_id, t.tipo
      from public.videos v join public.temas t on t.id = v.tema_id
     where v.activo and t.activo
       and (p.rol = 'admin' or p.nivel >= greatest(v.nivel_minimo, t.nivel_minimo))
       and not exists (select 1 from public.contenido_visto c where c.usuario_id = v_uid and c.video_id = v.id)
       and not exists (select 1 from public.progreso pr where pr.usuario_id = v_uid and pr.video_id = v.id)
       and not exists (select 1 from public.accesos a where a.usuario_id = v_uid and a.video_id = v.id)
  )
  select jsonb_build_object(
    'tema',   (select count(*) from nuevos where tipo = 'tema'),
    'taller', (select count(*) from nuevos where tipo = 'taller'),
    'curso',  (select count(*) from nuevos where tipo = 'curso'),
    'por_tema', coalesce((select jsonb_object_agg(tema_id, n) from (select tema_id, count(*) as n from nuevos group by tema_id) x), '{}'::jsonb),
    'videos', coalesce((select jsonb_agg(id) from nuevos), '[]'::jsonb),
    'evaluaciones',
      (select count(*) from public.asignaciones_prueba a where a.usuario_id = v_uid and a.estado = 'asignada')
      + (case when p.rol = 'admin' then 0 else
          (select count(*) from public.evaluaciones e join public.videos v on v.id = e.video_id
            where e.activo and v.activo and public.tiene_acceso(v.id)
              and not exists (select 1 from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = v_uid)) end)
  ) into v_res;
  return v_res;
end $$;

-- Todas las evaluaciones de video a las que el usuario tiene acceso
create or replace function public.evaluaciones_disponibles()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'titulo', e.titulo,
      'video', jsonb_build_object('id', v.id, 'titulo', v.titulo),
      'tema', jsonb_build_object('id', t.id, 'nombre', t.nombre, 'tipo', t.tipo),
      'intentos', (select count(*) from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = auth.uid()),
      'ultima', (select jsonb_build_object('estado', en.estado, 'estrellas', en.estrellas)
                   from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = auth.uid()
                  order by en.intento desc limit 1)
    ) order by t.orden, t.creado_en, v.orden, v.creado_en), '[]')
  from public.evaluaciones e
  join public.videos v on v.id = e.video_id
  join public.temas t on t.id = v.tema_id
  where e.activo and v.activo and t.activo and auth.uid() is not null and public.tiene_acceso(v.id);
$$;

-- ============================================================ mensajes privados
alter table public.perfiles add column acepta_mensajes boolean not null default true;
grant update (acepta_mensajes) on public.perfiles to authenticated;

create table public.mensajes (
  id           uuid primary key default gen_random_uuid(),
  de_usuario   uuid not null references public.perfiles (id) on delete cascade,
  para_usuario uuid not null references public.perfiles (id) on delete cascade,
  texto        text not null check (length(texto) between 1 and 1000),
  creado_en    timestamptz not null default now(),
  leido_en     timestamptz,
  check (de_usuario <> para_usuario)
);
create index mensajes_para_idx on public.mensajes (para_usuario, de_usuario, creado_en desc);
create index mensajes_de_idx on public.mensajes (de_usuario, para_usuario, creado_en desc);
create index mensajes_no_leidos_idx on public.mensajes (para_usuario) where leido_en is null;
alter table public.mensajes enable row level security;
create policy mensajes_propios on public.mensajes for select to authenticated
  using ((select auth.uid()) in (de_usuario, para_usuario));
revoke all on public.mensajes from anon;
revoke insert, update, delete on public.mensajes from authenticated;

create table public.bloqueos_mensajes (
  usuario_id   uuid not null references public.perfiles (id) on delete cascade,
  bloqueado_id uuid not null references public.perfiles (id) on delete cascade,
  creado_en    timestamptz not null default now(),
  primary key (usuario_id, bloqueado_id)
);
create index bloqueos_mensajes_bloqueado_idx on public.bloqueos_mensajes (bloqueado_id);
alter table public.bloqueos_mensajes enable row level security;
create policy bloqueos_propios on public.bloqueos_mensajes for select to authenticated
  using (usuario_id = (select auth.uid()));
revoke all on public.bloqueos_mensajes from anon;
revoke insert, update, delete on public.bloqueos_mensajes from authenticated;

-- Buscar a quién escribir: solo nombre (nunca el correo). Sin texto: los administradores.
create or replace function public.buscar_usuarios(p_texto text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_t text := trim(coalesce(p_texto, ''));
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  if v_t <> '' and length(v_t) < 3 then raise exception 'Escribe al menos 3 letras del nombre'; end if;
  v_t := replace(replace(replace(v_t, '\', '\\'), '%', '\%'), '_', '\_');
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre, 'admin', x.rol = 'admin') order by x.rol = 'admin' desc, x.nombre)
    from (select p.id, coalesce(nullif(trim(p.nombre), ''), 'Usuario') as nombre, p.rol
            from public.perfiles p
           where p.activo and p.id <> v_uid
             and (case when v_t = '' then p.rol = 'admin'
                       else p.nombre ilike '%' || v_t || '%' and (p.acepta_mensajes or p.rol = 'admin') end)
             and not exists (select 1 from public.bloqueos_mensajes b where b.usuario_id = p.id and b.bloqueado_id = v_uid)
           order by p.nombre limit 10) x), '[]');
end $$;

create or replace function public.enviar_mensaje_directo(p_para uuid, p_texto text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid(); yo public.perfiles; otro public.perfiles;
  v_texto text := trim(coalesce(p_texto, '')); m public.mensajes;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  select * into yo from public.perfiles where id = v_uid;
  if not found or not yo.activo then raise exception 'Usuario no disponible'; end if;
  if yo.chat_bloqueado then raise exception 'Tu acceso a los mensajes está suspendido'; end if;
  if v_texto = '' then raise exception 'Escribe un mensaje'; end if;
  if length(v_texto) > 1000 then raise exception 'El mensaje es demasiado largo (máximo 1000 caracteres)'; end if;
  if p_para = v_uid then raise exception 'No puedes escribirte a ti mismo'; end if;
  select * into otro from public.perfiles where id = p_para;
  if not found or not otro.activo then raise exception 'Esta persona no está disponible'; end if;
  if exists (select 1 from public.bloqueos_mensajes where usuario_id = v_uid and bloqueado_id = p_para) then
    raise exception 'Bloqueaste a esta persona: desbloquéala para escribirle';
  end if;
  if exists (select 1 from public.bloqueos_mensajes where usuario_id = p_para and bloqueado_id = v_uid) then
    raise exception 'Esta persona no recibe tus mensajes';
  end if;
  -- Quien no acepta mensajes solo recibe de administradores o de quien ya le escribió antes
  if not otro.acepta_mensajes and yo.rol <> 'admin'
     and not exists (select 1 from public.mensajes where de_usuario = p_para and para_usuario = v_uid) then
    raise exception 'Esta persona no recibe mensajes privados';
  end if;
  if exists (select 1 from public.mensajes where de_usuario = v_uid and creado_en > now() - interval '1 second') then
    raise exception 'Espera un momento antes de enviar otro mensaje';
  end if;
  if (select count(*) from public.mensajes where de_usuario = v_uid and creado_en > now() - interval '1 day') >= 300 then
    raise exception 'Llegaste al límite de mensajes por hoy';
  end if;
  insert into public.mensajes (de_usuario, para_usuario, texto) values (v_uid, p_para, v_texto) returning * into m;
  perform realtime.send(jsonb_build_object('id', m.id, 'de', v_uid, 'nombre', coalesce(nullif(trim(yo.nombre), ''), 'Usuario'),
                                           'texto', m.texto, 'creado_en', m.creado_en), 'mensaje', 'usuario:' || p_para, true);
  return jsonb_build_object('id', m.id, 'de_usuario', m.de_usuario, 'para_usuario', m.para_usuario, 'texto', m.texto, 'creado_en', m.creado_en);
end $$;

create or replace function public.mis_conversaciones()
returns jsonb language sql stable security definer set search_path = '' as $$
  with m as (
    select x.*, case when x.de_usuario = auth.uid() then x.para_usuario else x.de_usuario end as otro
      from public.mensajes x where auth.uid() in (x.de_usuario, x.para_usuario)
  ), u as (
    select distinct on (otro) otro, texto, de_usuario = auth.uid() as mio, creado_en from m order by otro, creado_en desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', u.otro, 'nombre', coalesce(nullif(trim(p.nombre), ''), 'Usuario'), 'admin', p.rol = 'admin',
      'texto', u.texto, 'mio', u.mio, 'creado_en', u.creado_en,
      'no_leidos', (select count(*) from public.mensajes n where n.para_usuario = auth.uid() and n.de_usuario = u.otro and n.leido_en is null),
      'bloqueado', exists (select 1 from public.bloqueos_mensajes b where b.usuario_id = auth.uid() and b.bloqueado_id = u.otro)
    ) order by u.creado_en desc), '[]')
  from u join public.perfiles p on p.id = u.otro;
$$;

create or replace function public.ver_conversacion(p_otro uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); otro public.perfiles;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  select * into otro from public.perfiles where id = p_otro;
  if not found or p_otro = v_uid then raise exception 'Conversación no disponible'; end if;
  update public.mensajes set leido_en = now() where para_usuario = v_uid and de_usuario = p_otro and leido_en is null;
  return jsonb_build_object(
    'otro', jsonb_build_object('id', otro.id, 'nombre', coalesce(nullif(trim(otro.nombre), ''), 'Usuario'), 'admin', otro.rol = 'admin', 'activo', otro.activo),
    'bloqueado', exists (select 1 from public.bloqueos_mensajes where usuario_id = v_uid and bloqueado_id = p_otro),
    'mensajes', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'mio', x.de_usuario = v_uid, 'texto', x.texto, 'creado_en', x.creado_en) order by x.creado_en)
                            from (select * from public.mensajes
                                   where (de_usuario = v_uid and para_usuario = p_otro) or (de_usuario = p_otro and para_usuario = v_uid)
                                   order by creado_en desc limit 200) x), '[]'));
end $$;

create or replace function public.marcar_mensajes_leidos(p_otro uuid)
returns void language sql security definer set search_path = '' as $$
  update public.mensajes set leido_en = now() where para_usuario = auth.uid() and de_usuario = p_otro and leido_en is null;
$$;

create or replace function public.bloquear_contacto(p_otro uuid, p_bloquear boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if p_otro = auth.uid() then raise exception 'No puedes bloquearte a ti mismo'; end if;
  if p_bloquear then
    if exists (select 1 from public.perfiles where id = p_otro and rol = 'admin') then raise exception 'No puedes bloquear a un administrador'; end if;
    insert into public.bloqueos_mensajes (usuario_id, bloqueado_id) values (auth.uid(), p_otro) on conflict do nothing;
  else
    delete from public.bloqueos_mensajes where usuario_id = auth.uid() and bloqueado_id = p_otro;
  end if;
end $$;

-- El buzón personal (usuario:<uid>) siempre es escuchable por su dueño,
-- aunque esté suspendido o bloqueado del chat (así recibe el aviso de suspensión).
create or replace function public.chat_permitido(p_topic text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or p_topic is null then return false; end if;
  if p_topic = 'usuario:' || v_uid then return true; end if;
  if exists (select 1 from public.perfiles where id = v_uid and (chat_bloqueado or not activo)) then return false; end if;
  if p_topic like 'sala:%' then
    return exists (select 1 from public.salas where id::text = substr(p_topic, 6) and activo);
  end if;
  if p_topic like 'privado:%' then
    return exists (select 1 from public.chat_privados where id::text = substr(p_topic, 9)
                    and estado = 'aceptada' and v_uid in (de_usuario, para_usuario));
  end if;
  return false;
end $$;

revoke all on function public.marcar_visto(uuid), public.novedades(), public.evaluaciones_disponibles(),
  public.buscar_usuarios(text), public.enviar_mensaje_directo(uuid, text), public.mis_conversaciones(),
  public.ver_conversacion(uuid), public.marcar_mensajes_leidos(uuid), public.bloquear_contacto(uuid, boolean) from public, anon;
grant execute on function public.marcar_visto(uuid), public.novedades(), public.evaluaciones_disponibles(),
  public.buscar_usuarios(text), public.enviar_mensaje_directo(uuid, text), public.mis_conversaciones(),
  public.ver_conversacion(uuid), public.marcar_mensajes_leidos(uuid), public.bloquear_contacto(uuid, boolean) to authenticated;
