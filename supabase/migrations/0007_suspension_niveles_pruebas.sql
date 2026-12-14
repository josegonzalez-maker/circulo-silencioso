-- =====================================================================
-- Círculo Silencioso · Suspensión de cuentas, niveles 0–7 y pruebas de nivel
--   * El administrador suspende (con motivo) o reactiva una cuenta: se
--     bloquea el inicio de sesión, se cierran sus sesiones y la app sale sola.
--   * Cada usuario tiene un nivel de 0 a 7 que solo el administrador cambia.
--   * Temas y videos pueden pedir un nivel mínimo.
--   * Pruebas de nivel: cuestionarios que el administrador asigna a un
--     usuario; si la aprueba, sube al nivel de la prueba.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Historial de la cuenta (suspensiones y cambios de nivel)
-- ---------------------------------------------------------------------
alter table public.perfiles add column nivel smallint not null default 0 check (nivel between 0 and 7);
alter table public.perfiles add column suspendido_motivo text;
alter table public.perfiles add column suspendido_en timestamptz;

create table public.historial_cuenta (
  id             uuid primary key default gen_random_uuid(),
  usuario_id     uuid not null references public.perfiles (id) on delete cascade,
  tipo           text not null check (tipo in ('suspendida', 'reactivada', 'nivel')),
  nivel_anterior smallint,
  nivel_nuevo    smallint,
  motivo         text,
  admin_id       uuid references public.perfiles (id) on delete set null,
  creado_en      timestamptz not null default now()
);
create index historial_cuenta_usuario_idx on public.historial_cuenta (usuario_id, creado_en desc);
create index historial_cuenta_admin_idx on public.historial_cuenta (admin_id);
alter table public.historial_cuenta enable row level security;
create policy historial_cuenta_admin on public.historial_cuenta for select to authenticated
  using ((select public.es_admin()));
revoke all on public.historial_cuenta from anon;
revoke insert, update, delete on public.historial_cuenta from authenticated;

-- ---------------------------------------------------------------------
-- 2. Suspender / reactivar
-- ---------------------------------------------------------------------
create or replace function public.admin_suspender_usuario(p_usuario uuid, p_suspender boolean, p_motivo text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare u public.perfiles; v_motivo text := nullif(trim(coalesce(p_motivo, '')), ''); s record;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_usuario = auth.uid() then raise exception 'No puedes suspender tu propia cuenta'; end if;
  select * into u from public.perfiles where id = p_usuario for update;
  if not found then raise exception 'Usuario no encontrado'; end if;

  if p_suspender then
    if u.rol = 'admin' then raise exception 'Primero quítale el rol de administrador'; end if;
    if v_motivo is null then raise exception 'Indica el motivo de la suspensión'; end if;
    if not u.activo then raise exception 'La cuenta ya está suspendida'; end if;
    update public.perfiles set activo = false, suspendido_motivo = v_motivo, suspendido_en = now() where id = p_usuario;
    -- No puede volver a entrar y sus sesiones abiertas se cierran
    update auth.users set banned_until = now() + interval '100 years' where id = p_usuario;
    delete from auth.refresh_tokens where user_id = p_usuario::text;
    delete from auth.sessions where user_id = p_usuario;
    -- Sale de las salas y se cierran sus chats privados
    for s in delete from public.chat_sesiones where usuario_id = p_usuario returning sala_id, alias, clave loop
      perform realtime.send(jsonb_build_object('tipo', 'salida', 'alias', s.alias, 'clave', s.clave), 'presencia', 'sala:' || s.sala_id, true);
    end loop;
    update public.chat_privados set estado = 'cerrada', actualizado_en = now()
     where p_usuario in (de_usuario, para_usuario) and estado in ('pendiente', 'aceptada');
    -- Aviso inmediato a la app abierta para que cierre la sesión
    perform realtime.send(jsonb_build_object('motivo', v_motivo), 'suspendido', 'usuario:' || p_usuario, true);
    insert into public.historial_cuenta (usuario_id, tipo, motivo, admin_id) values (p_usuario, 'suspendida', v_motivo, auth.uid());
  else
    if u.activo then raise exception 'La cuenta ya está activa'; end if;
    update public.perfiles set activo = true, suspendido_motivo = null, suspendido_en = null where id = p_usuario;
    update auth.users set banned_until = null where id = p_usuario;
    insert into public.historial_cuenta (usuario_id, tipo, motivo, admin_id) values (p_usuario, 'reactivada', v_motivo, auth.uid());
    insert into public.notificaciones (usuario_id, titulo, cuerpo)
    values (p_usuario, 'Tu cuenta fue reactivada', coalesce(v_motivo, 'Ya puedes volver a usar la app.'));
  end if;
end $$;

-- Permisos: el rol se cambia aquí; activar/desactivar pasa por la suspensión
create or replace function public.admin_actualizar_usuario(p_usuario uuid, p_rol text, p_activo boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_activo boolean;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_rol not in ('usuario', 'admin') then raise exception 'Rol no válido'; end if;
  if p_usuario = auth.uid() and (p_rol <> 'admin' or not p_activo) then
    raise exception 'No puedes quitarte el rol de administrador ni desactivar tu propia cuenta';
  end if;
  select activo into v_activo from public.perfiles where id = p_usuario;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if p_rol = 'admin' and not v_activo then raise exception 'Primero reactiva la cuenta'; end if;
  update public.perfiles set rol = p_rol where id = p_usuario;
  if p_activo is distinct from v_activo then
    perform public.admin_suspender_usuario(p_usuario, not p_activo, 'Cambio desde Permisos');
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Niveles
-- ---------------------------------------------------------------------
alter table public.temas add column nivel_minimo smallint not null default 0 check (nivel_minimo between 0 and 7);
alter table public.videos add column nivel_minimo smallint not null default 0 check (nivel_minimo between 0 and 7);

drop view public.temas_resumen;
create view public.temas_resumen with (security_invoker = true) as
select t.*,
       (select count(*) from public.videos v where v.tema_id = t.id and v.activo) as cantidad_videos
from public.temas t;
revoke all on public.temas_resumen from anon;
grant select on public.temas_resumen to authenticated;

-- Nivel que pide un video (el mayor entre el del video y el de su tema)
create or replace function public.nivel_requerido(p_video uuid)
returns smallint language sql stable security definer set search_path = '' as $$
  select greatest(v.nivel_minimo, t.nivel_minimo) from public.videos v join public.temas t on t.id = v.tema_id where v.id = p_video;
$$;
revoke all on function public.nivel_requerido(uuid) from public, anon;
grant execute on function public.nivel_requerido(uuid) to authenticated;

create or replace function public.nivel_suficiente(p_usuario uuid, p_video uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.activo and p.nivel >= public.nivel_requerido(p_video) from public.perfiles p where p.id = p_usuario), false);
$$;
revoke all on function public.nivel_suficiente(uuid, uuid) from public, anon, authenticated;

create or replace function public.tiene_acceso(p_video_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.es_admin() or (
    ( exists (select 1 from public.accesos where usuario_id = auth.uid() and video_id = p_video_id)
      or exists (select 1 from public.videos v join public.inscripciones i on i.tema_id = v.tema_id
                  where v.id = p_video_id and i.usuario_id = auth.uid()) )
    and public.video_desbloqueado(auth.uid(), p_video_id)
    and public.nivel_suficiente(auth.uid(), p_video_id));
$$;

create or replace function public.desbloquear_video(p_video_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_costo integer; v_gratis_nuevos boolean; v_activo boolean; v_tipo text;
  v_saldo integer; v_creado timestamptz; v_dias integer; v_cobro integer; v_nivel smallint; v_req smallint;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;

  select saldo_tokens, creado_en, nivel into v_saldo, v_creado, v_nivel
  from public.perfiles where id = v_uid and activo for update;
  if not found then raise exception 'Usuario no disponible'; end if;

  if exists (select 1 from public.accesos where usuario_id = v_uid and video_id = p_video_id) then
    return jsonb_build_object('ok', true, 'ya_tenia_acceso', true, 'saldo', v_saldo);
  end if;

  select v.costo_tokens, v.gratis_para_nuevos, v.activo, t.tipo into v_costo, v_gratis_nuevos, v_activo, v_tipo
  from public.videos v join public.temas t on t.id = v.tema_id where v.id = p_video_id;
  if not found or not v_activo then raise exception 'Video no disponible'; end if;
  if v_tipo = 'curso' then raise exception 'Este video forma parte de un curso: inscríbete al curso para verlo'; end if;
  v_req := public.nivel_requerido(p_video_id);
  if v_nivel < v_req then raise exception 'Este video es para el nivel % en adelante (tu nivel es %)', v_req, v_nivel; end if;

  select dias_usuario_nuevo into v_dias from public.configuracion where id = 1;
  v_cobro := case
    when v_costo = 0 then 0
    when v_gratis_nuevos and v_creado > now() - make_interval(days => coalesce(v_dias, 0)) then 0
    else v_costo end;

  if v_saldo < v_cobro then
    return jsonb_build_object('ok', false, 'motivo', 'saldo_insuficiente', 'costo', v_cobro, 'saldo', v_saldo);
  end if;

  if v_cobro > 0 then
    update public.perfiles set saldo_tokens = saldo_tokens - v_cobro
    where id = v_uid returning saldo_tokens into v_saldo;
    insert into public.movimientos (usuario_id, tipo, cantidad, saldo_resultante, video_id, nota)
    values (v_uid, 'consumo', -v_cobro, v_saldo, p_video_id, 'Desbloqueo de video');
  end if;

  insert into public.accesos (usuario_id, video_id, tokens_consumidos) values (v_uid, p_video_id, v_cobro);
  return jsonb_build_object('ok', true, 'tokens_consumidos', v_cobro, 'saldo', v_saldo);
end $$;

create or replace function public.inscribirse_curso(p_tema_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  t public.temas; v_saldo integer; v_costo integer; v_n integer; v_base integer; v_resto integer; v_nivel smallint;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  select saldo_tokens, nivel into v_saldo, v_nivel from public.perfiles where id = v_uid and activo for update;
  if not found then raise exception 'Usuario no disponible'; end if;

  select * into t from public.temas where id = p_tema_id;
  if not found or not t.activo or t.tipo <> 'curso' then raise exception 'Curso no disponible'; end if;
  if v_nivel < t.nivel_minimo then raise exception 'Este curso es para el nivel % en adelante (tu nivel es %)', t.nivel_minimo, v_nivel; end if;
  if exists (select 1 from public.inscripciones where usuario_id = v_uid and tema_id = p_tema_id) then
    return jsonb_build_object('ok', true, 'ya_inscrito', true, 'saldo', v_saldo);
  end if;

  v_costo := coalesce(t.costo_tokens, 0);
  if v_saldo < v_costo then
    return jsonb_build_object('ok', false, 'motivo', 'saldo_insuficiente', 'costo', v_costo, 'saldo', v_saldo);
  end if;

  if v_costo > 0 then
    update public.perfiles set saldo_tokens = saldo_tokens - v_costo where id = v_uid returning saldo_tokens into v_saldo;
    insert into public.movimientos (usuario_id, tipo, cantidad, saldo_resultante, nota)
    values (v_uid, 'consumo', -v_costo, v_saldo, 'Inscripción al curso: ' || t.nombre);
  end if;
  insert into public.inscripciones (usuario_id, tema_id, tokens_consumidos) values (v_uid, p_tema_id, v_costo);

  select count(*) into v_n from public.videos where tema_id = p_tema_id and activo;
  if v_n > 0 then
    v_base := v_costo / v_n; v_resto := v_costo % v_n;
    insert into public.accesos (usuario_id, video_id, tokens_consumidos)
    select v_uid, id, v_base + case when rn <= v_resto then 1 else 0 end
      from (select id, row_number() over (order by orden, creado_en) as rn
              from public.videos where tema_id = p_tema_id and activo) x
    on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true, 'tokens_consumidos', v_costo, 'saldo', v_saldo);
end $$;

-- Admin: asignar nivel (queda en el historial y el usuario recibe aviso)
create or replace function public.admin_asignar_nivel(p_usuario uuid, p_nivel integer, p_motivo text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_antes smallint;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_nivel is null or p_nivel not between 0 and 7 then raise exception 'El nivel va de 0 a 7'; end if;
  select nivel into v_antes from public.perfiles where id = p_usuario for update;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if v_antes = p_nivel then raise exception 'El usuario ya tiene el nivel %', p_nivel; end if;
  update public.perfiles set nivel = p_nivel where id = p_usuario;
  insert into public.historial_cuenta (usuario_id, tipo, nivel_anterior, nivel_nuevo, motivo, admin_id)
  values (p_usuario, 'nivel', v_antes, p_nivel, nullif(trim(coalesce(p_motivo, '')), ''), auth.uid());
  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (p_usuario, case when p_nivel > v_antes then format('¡Subiste al nivel %s!', p_nivel) else format('Tu nivel ahora es %s', p_nivel) end,
          case when p_nivel > v_antes then 'Tienes acceso a nuevos contenidos.' else null end);
end $$;

-- ---------------------------------------------------------------------
-- 4. Pruebas de nivel (reutilizan evaluaciones, preguntas y entregas)
-- ---------------------------------------------------------------------
alter table public.evaluaciones alter column video_id drop not null;
alter table public.evaluaciones add column nivel_objetivo smallint check (nivel_objetivo between 1 and 7);
alter table public.evaluaciones add constraint evaluaciones_video_o_prueba check ((video_id is null) <> (nivel_objetivo is null));

create table public.asignaciones_prueba (
  id             uuid primary key default gen_random_uuid(),
  evaluacion_id  uuid not null references public.evaluaciones (id) on delete restrict,
  usuario_id     uuid not null references public.perfiles (id) on delete cascade,
  nota           text,
  estado         text not null default 'asignada' check (estado in ('asignada', 'enviada', 'completada', 'cancelada')),
  asignado_por   uuid references public.perfiles (id) on delete set null,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index asignaciones_prueba_una_activa on public.asignaciones_prueba (evaluacion_id, usuario_id) where estado in ('asignada', 'enviada');
create index asignaciones_prueba_usuario_idx on public.asignaciones_prueba (usuario_id, creado_en desc);
create index asignaciones_prueba_asignado_por_idx on public.asignaciones_prueba (asignado_por);
alter table public.asignaciones_prueba enable row level security;
create policy asignaciones_prueba_leer on public.asignaciones_prueba for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.es_admin()));
revoke all on public.asignaciones_prueba from anon;
revoke insert, update, delete on public.asignaciones_prueba from authenticated;

-- Los usuarios solo ven evaluaciones de videos o pruebas que se les asignaron
drop policy evaluaciones_leer on public.evaluaciones;
create policy evaluaciones_leer on public.evaluaciones for select to authenticated
  using ((select public.es_admin())
         or (activo and (video_id is not null
             or exists (select 1 from public.asignaciones_prueba a where a.evaluacion_id = evaluaciones.id and a.usuario_id = (select auth.uid())))));

-- Admin: crear o editar una prueba de nivel con sus preguntas
create or replace function public.guardar_prueba(p_id uuid, p_titulo text, p_instrucciones text, p_nivel integer,
  p_activo boolean, p_preguntas jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; p jsonb; i integer := 0;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if coalesce(trim(p_titulo), '') = '' then raise exception 'Escribe el título de la prueba'; end if;
  if p_nivel is null or p_nivel not between 1 and 7 then raise exception 'Elige el nivel al que permite subir (1 a 7)'; end if;
  if jsonb_typeof(p_preguntas) <> 'array' or jsonb_array_length(p_preguntas) = 0 then raise exception 'Agrega al menos una pregunta'; end if;

  if v_id is null then
    insert into public.evaluaciones (video_id, nivel_objetivo, titulo, instrucciones, activo)
    values (null, p_nivel, trim(p_titulo), nullif(trim(coalesce(p_instrucciones, '')), ''), coalesce(p_activo, true))
    returning id into v_id;
  else
    update public.evaluaciones set nivel_objetivo = p_nivel, titulo = trim(p_titulo),
           instrucciones = nullif(trim(coalesce(p_instrucciones, '')), ''), activo = coalesce(p_activo, true)
     where id = v_id and video_id is null;
    if not found then raise exception 'Prueba no encontrada'; end if;
  end if;

  delete from public.evaluacion_preguntas where evaluacion_id = v_id;
  for p in select * from jsonb_array_elements(p_preguntas) loop
    if coalesce(trim(p ->> 'enunciado'), '') = '' then raise exception 'La pregunta % no tiene enunciado', i + 1; end if;
    insert into public.evaluacion_preguntas (evaluacion_id, orden, tipo, enunciado, opciones, correcta)
    values (v_id, i, p ->> 'tipo', trim(p ->> 'enunciado'),
            case when p ->> 'tipo' = 'opcion' then p -> 'opciones' end,
            case when p ->> 'tipo' = 'opcion' then (p ->> 'correcta')::integer end);
    i := i + 1;
  end loop;
  return v_id;
end $$;

-- Admin: asignar una prueba a un usuario
create or replace function public.admin_asignar_prueba(p_evaluacion uuid, p_usuario uuid, p_nota text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.evaluaciones; v_id uuid; v_nivel smallint; v_activo boolean;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  select * into e from public.evaluaciones where id = p_evaluacion and video_id is null;
  if not found then raise exception 'Prueba no encontrada'; end if;
  if not e.activo then raise exception 'La prueba está desactivada'; end if;
  if not exists (select 1 from public.evaluacion_preguntas where evaluacion_id = e.id) then raise exception 'La prueba no tiene preguntas'; end if;
  select nivel, activo into v_nivel, v_activo from public.perfiles where id = p_usuario;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if not v_activo then raise exception 'La cuenta está suspendida'; end if;
  if exists (select 1 from public.asignaciones_prueba where evaluacion_id = e.id and usuario_id = p_usuario and estado in ('asignada', 'enviada')) then
    raise exception 'El usuario ya tiene esta prueba pendiente';
  end if;
  insert into public.asignaciones_prueba (evaluacion_id, usuario_id, nota, asignado_por)
  values (e.id, p_usuario, nullif(trim(coalesce(p_nota, '')), ''), auth.uid()) returning id into v_id;
  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (p_usuario, 'Tienes una prueba de nivel', format('"%s": si la apruebas, subes al nivel %s. Búscala en tu Perfil.', e.titulo, e.nivel_objetivo));
  return v_id;
end $$;

create or replace function public.admin_cancelar_prueba(p_asignacion uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  update public.asignaciones_prueba set estado = 'cancelada', actualizado_en = now() where id = p_asignacion and estado = 'asignada';
  if not found then raise exception 'Solo se puede cancelar una prueba que aún no se ha respondido'; end if;
end $$;

-- Usuario: mis pruebas de nivel
create or replace function public.mis_pruebas()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'evaluacion_id', e.id, 'titulo', e.titulo, 'nivel_objetivo', e.nivel_objetivo,
      'estado', a.estado, 'nota', a.nota, 'creado_en', a.creado_en,
      'resultado', (select jsonb_build_object('estado', en.estado, 'estrellas', en.estrellas, 'comentario', en.comentario)
                      from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = a.usuario_id and en.creado_en >= a.creado_en
                     order by en.intento desc limit 1)
    ) order by a.creado_en desc), '[]')
  from public.asignaciones_prueba a join public.evaluaciones e on e.id = a.evaluacion_id
  where a.usuario_id = auth.uid() and a.estado <> 'cancelada';
$$;

-- Ver evaluación o prueba (sin las respuestas correctas)
create or replace function public.ver_evaluacion(p_evaluacion uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e public.evaluaciones; v_asignada boolean; v_vid jsonb; v_tema jsonb;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  select * into e from public.evaluaciones where id = p_evaluacion and activo;
  if not found then raise exception 'Evaluación no disponible'; end if;
  if e.video_id is null then
    if not exists (select 1 from public.asignaciones_prueba where evaluacion_id = e.id and usuario_id = auth.uid() and estado <> 'cancelada') then
      raise exception 'Esta prueba no te ha sido asignada';
    end if;
    v_asignada := exists (select 1 from public.asignaciones_prueba where evaluacion_id = e.id and usuario_id = auth.uid() and estado = 'asignada');
  else
    if not public.tiene_acceso(e.video_id) then raise exception 'Primero debes tener acceso al video'; end if;
    select jsonb_build_object('id', v.id, 'titulo', v.titulo), jsonb_build_object('id', t.id, 'nombre', t.nombre, 'tipo', t.tipo)
      into v_vid, v_tema
      from public.videos v join public.temas t on t.id = v.tema_id where v.id = e.video_id;
  end if;
  return jsonb_build_object(
    'id', e.id, 'titulo', e.titulo, 'instrucciones', e.instrucciones,
    'prueba', e.video_id is null, 'nivel_objetivo', e.nivel_objetivo, 'asignada', coalesce(v_asignada, false),
    'video', v_vid, 'tema', v_tema,
    'preguntas', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'tipo', p.tipo, 'enunciado', p.enunciado, 'opciones', p.opciones)
                                   order by p.orden) from public.evaluacion_preguntas p where p.evaluacion_id = e.id), '[]'),
    'entregas', coalesce((select jsonb_agg(jsonb_build_object('intento', en.intento, 'estado', en.estado, 'estrellas', en.estrellas,
                                   'comentario', en.comentario, 'creado_en', en.creado_en, 'revisado_en', en.revisado_en)
                                   order by en.intento desc)
                          from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = auth.uid()), '[]')
  );
end $$;

create or replace function public.enviar_evaluacion(p_evaluacion uuid, p_respuestas jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid(); e public.evaluaciones; p public.evaluacion_preguntas;
  v_resp jsonb := '[]'; v_valor jsonb; v_texto text; v_op integer;
  v_aciertos integer := 0; v_total integer := 0; v_intento integer; v_id uuid; v_nombre text; v_asig uuid;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  if not exists (select 1 from public.perfiles where id = v_uid and activo) then raise exception 'Usuario no disponible'; end if;
  select * into e from public.evaluaciones where id = p_evaluacion and activo;
  if not found then raise exception 'Evaluación no disponible'; end if;
  if e.video_id is null then
    select id into v_asig from public.asignaciones_prueba
     where evaluacion_id = e.id and usuario_id = v_uid and estado = 'asignada' for update;
    if not found then raise exception 'No tienes esta prueba asignada'; end if;
  else
    if not public.tiene_acceso(e.video_id) then raise exception 'Primero debes tener acceso al video'; end if;
    if exists (select 1 from public.entregas where evaluacion_id = e.id and usuario_id = v_uid and estado = 'aprobada') then
      raise exception 'Ya aprobaste esta evaluación';
    end if;
  end if;
  if exists (select 1 from public.entregas where evaluacion_id = e.id and usuario_id = v_uid and estado = 'pendiente') then
    raise exception 'Ya enviaste esta evaluación: espera la revisión';
  end if;

  for p in select * from public.evaluacion_preguntas where evaluacion_id = e.id order by orden loop
    v_valor := p_respuestas -> p.id::text;
    if p.tipo = 'abierta' then
      v_texto := trim(coalesce(v_valor #>> '{}', ''));
      if v_texto = '' then raise exception 'Responde todas las preguntas'; end if;
      if length(v_texto) > 4000 then raise exception 'Una respuesta es demasiado larga'; end if;
      v_resp := v_resp || jsonb_build_array(jsonb_build_object('pregunta_id', p.id, 'tipo', p.tipo,
                  'enunciado', p.enunciado, 'respuesta', v_texto));
    else
      begin v_op := (v_valor #>> '{}')::integer; exception when others then v_op := null; end;
      if v_op is null or v_op < 0 or v_op >= jsonb_array_length(p.opciones) then raise exception 'Responde todas las preguntas'; end if;
      v_total := v_total + 1;
      if v_op = p.correcta then v_aciertos := v_aciertos + 1; end if;
      v_resp := v_resp || jsonb_build_array(jsonb_build_object('pregunta_id', p.id, 'tipo', p.tipo, 'enunciado', p.enunciado,
                  'opciones', p.opciones, 'elegida', v_op, 'correcta', p.correcta, 'acierto', v_op = p.correcta));
    end if;
  end loop;
  if jsonb_array_length(v_resp) = 0 then raise exception 'Esta evaluación aún no tiene preguntas'; end if;

  select count(*) + 1 into v_intento from public.entregas where evaluacion_id = e.id and usuario_id = v_uid;
  insert into public.entregas (evaluacion_id, usuario_id, intento, respuestas, aciertos, total_opcion)
  values (e.id, v_uid, v_intento, v_resp, v_aciertos, v_total) returning id into v_id;
  if v_asig is not null then
    update public.asignaciones_prueba set estado = 'enviada', actualizado_en = now() where id = v_asig;
  end if;

  select coalesce(nombre, correo) into v_nombre from public.perfiles where id = v_uid;
  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  select id, case when e.video_id is null then 'Prueba de nivel por revisar' else 'Evaluación por revisar' end,
         format('%s respondió "%s".', v_nombre, e.titulo)
    from public.perfiles where rol = 'admin' and activo;
  return v_id;
end $$;

create or replace function public.revisar_entrega(p_entrega uuid, p_estrellas integer, p_aprobada boolean, p_comentario text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare en public.entregas; e public.evaluaciones; v_tipo text; v_cuerpo text; v_coment text; v_antes smallint;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_estrellas is null or p_estrellas not between 1 and 5 then raise exception 'Califica de 1 a 5 estrellas'; end if;
  select * into en from public.entregas where id = p_entrega for update;
  if not found then raise exception 'Entrega no encontrada'; end if;
  if en.estado <> 'pendiente' then raise exception 'Esta entrega ya fue revisada'; end if;
  select * into e from public.evaluaciones where id = en.evaluacion_id;
  v_coment := nullif(trim(coalesce(p_comentario, '')), '');

  update public.entregas
     set estado = case when p_aprobada then 'aprobada' else 'repetir' end, estrellas = p_estrellas,
         comentario = v_coment, revisado_por = auth.uid(), revisado_en = now()
   where id = p_entrega;

  if e.video_id is null then
    -- Prueba de nivel
    update public.asignaciones_prueba set estado = 'completada', actualizado_en = now()
     where evaluacion_id = e.id and usuario_id = en.usuario_id and estado = 'enviada';
    v_cuerpo := repeat('★', p_estrellas) || repeat('☆', 5 - p_estrellas) || coalesce(' ' || v_coment, '');
    if p_aprobada then
      select nivel into v_antes from public.perfiles where id = en.usuario_id for update;
      if v_antes < e.nivel_objetivo then
        update public.perfiles set nivel = e.nivel_objetivo where id = en.usuario_id;
        insert into public.historial_cuenta (usuario_id, tipo, nivel_anterior, nivel_nuevo, motivo, admin_id)
        values (en.usuario_id, 'nivel', v_antes, e.nivel_objetivo, format('Aprobó la prueba "%s"', e.titulo), auth.uid());
        insert into public.notificaciones (usuario_id, titulo, cuerpo)
        values (en.usuario_id, format('¡Aprobaste! Subiste al nivel %s', e.nivel_objetivo), v_cuerpo || ' Tienes acceso a nuevos contenidos.');
      else
        insert into public.notificaciones (usuario_id, titulo, cuerpo)
        values (en.usuario_id, format('Aprobaste "%s"', e.titulo), v_cuerpo);
      end if;
    else
      insert into public.notificaciones (usuario_id, titulo, cuerpo)
      values (en.usuario_id, format('Resultado de "%s"', e.titulo), v_cuerpo || ' Esta vez no subiste de nivel. El administrador podrá asignártela de nuevo.');
    end if;
    return;
  end if;

  select t.tipo into v_tipo from public.videos v join public.temas t on t.id = v.tema_id where v.id = e.video_id;
  v_cuerpo := format('%s %s', repeat('★', p_estrellas) || repeat('☆', 5 - p_estrellas),
    case when p_aprobada and v_tipo = 'curso' then 'Ya puedes continuar con el siguiente video.'
         when p_aprobada then '¡Buen trabajo!'
         else 'Te sugerimos repasar el video y volver a responderla.' end);
  if v_coment is not null then v_cuerpo := v_cuerpo || ' Comentario: ' || v_coment; end if;
  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (en.usuario_id, case when p_aprobada then format('Aprobaste "%s"', e.titulo) else format('Repite "%s"', e.titulo) end, v_cuerpo);
end $$;

revoke all on function public.admin_suspender_usuario(uuid, boolean, text), public.admin_asignar_nivel(uuid, integer, text),
  public.guardar_prueba(uuid, text, text, integer, boolean, jsonb), public.admin_asignar_prueba(uuid, uuid, text),
  public.admin_cancelar_prueba(uuid), public.mis_pruebas() from public, anon;
grant execute on function public.admin_suspender_usuario(uuid, boolean, text), public.admin_asignar_nivel(uuid, integer, text),
  public.guardar_prueba(uuid, text, text, integer, boolean, jsonb), public.admin_asignar_prueba(uuid, uuid, text),
  public.admin_cancelar_prueba(uuid), public.mis_pruebas() to authenticated;

-- Cuentas que ya estaban desactivadas: también quedan sin poder entrar
update auth.users u set banned_until = now() + interval '100 years'
  from public.perfiles p where p.id = u.id and not p.activo;
