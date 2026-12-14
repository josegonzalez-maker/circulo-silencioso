-- =====================================================================
-- Círculo Silencioso · Formas de pago, tipos de estudio y evaluaciones
--   * Formas de pago configurables: Pago móvil, Transferencia, Binance Pay
--   * Tipos de estudio: tema (solo avance), taller (evaluaciones no
--     prelativas) y curso (precio único, secuencia y evaluaciones
--     prelativas que el administrador califica con 1 a 5 estrellas)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Formas de pago
-- ---------------------------------------------------------------------
create table public.metodos_pago (
  id            uuid primary key default gen_random_uuid(),
  tipo          text not null check (tipo in ('pago_movil', 'transferencia', 'binance_pay')),
  nombre        text not null,                 -- lo que ve el usuario, ej. "Banesco"
  moneda        text not null,                 -- VES, USDT, USD…
  datos         jsonb not null default '{}',   -- campos según el tipo (banco, teléfono, Pay ID…)
  instrucciones text,
  orden         integer not null default 0,
  activo        boolean not null default true,
  creado_en     timestamptz not null default now()
);
alter table public.metodos_pago enable row level security;
create policy metodos_pago_leer on public.metodos_pago for select to authenticated
  using (activo or (select public.es_admin()));
create policy metodos_pago_admin on public.metodos_pago for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));
revoke all on public.metodos_pago from anon;

-- Recargas: forma de pago elegida (Binance Pay pasa a ser un método válido)
alter table public.recargas drop constraint recargas_metodo_pago_check;
alter table public.recargas add constraint recargas_metodo_pago_check
  check (metodo_pago in ('transferencia', 'pago_movil', 'binance_pay'));
alter table public.recargas add column metodo_pago_id uuid references public.metodos_pago (id) on delete set null;
create index recargas_metodo_pago_idx on public.recargas (metodo_pago_id);
grant insert (metodo_pago_id) on public.recargas to authenticated;

-- Control de ingresos: Binance Pay también es un pago
alter table public.asignaciones_tokens drop constraint asignaciones_tokens_check;
alter table public.asignaciones_tokens drop constraint asignaciones_tokens_concepto_check;
alter table public.asignaciones_tokens add constraint asignaciones_tokens_concepto_check
  check (concepto in ('transferencia', 'pago_movil', 'binance_pay', 'promocion', 'gratuita', 'bienvenida'));
alter table public.asignaciones_tokens add constraint asignaciones_tokens_pago_check
  check ((concepto in ('transferencia', 'pago_movil', 'binance_pay')) = (monto > 0));

-- La forma de pago debe estar activa; el tipo se toma de ella
create or replace function public.validar_recarga()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_tipo text;
begin
  if new.paquete_id is not null and not exists (select 1 from public.paquetes where id = new.paquete_id and activo) then
    raise exception 'El paquete no está disponible';
  end if;
  if new.comprobante_path is not null and split_part(new.comprobante_path, '/', 1) <> new.usuario_id::text then
    raise exception 'Comprobante no válido';
  end if;
  if new.metodo_pago_id is not null then
    select tipo into v_tipo from public.metodos_pago where id = new.metodo_pago_id and activo;
    if v_tipo is null then raise exception 'La forma de pago no está disponible'; end if;
    new.metodo_pago := v_tipo;
  end if;
  return new;
end $$;
revoke all on function public.validar_recarga() from public, anon, authenticated;

create or replace function public.aprobar_recarga(p_recarga_id uuid, p_tokens integer, p_nota text default null,
  p_concepto text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.recargas; v_saldo integer; v_concepto text;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_tokens is null or p_tokens <= 0 then raise exception 'La cantidad de tokens debe ser mayor a 0'; end if;

  select * into r from public.recargas where id = p_recarga_id for update;
  if not found then raise exception 'Recarga no encontrada'; end if;
  if r.estado <> 'pendiente' then raise exception 'La recarga ya fue procesada'; end if;
  v_concepto := coalesce(p_concepto, r.metodo_pago, 'transferencia');
  if v_concepto not in ('transferencia', 'pago_movil', 'binance_pay') then raise exception 'Concepto no válido para un pago'; end if;

  update public.recargas
     set estado = 'aprobada', tokens_asignados = p_tokens, nota_admin = p_nota, metodo_pago = v_concepto,
         revisado_por = auth.uid(), revisado_en = now()
   where id = p_recarga_id;

  update public.perfiles set saldo_tokens = saldo_tokens + p_tokens
   where id = r.usuario_id returning saldo_tokens into v_saldo;

  insert into public.movimientos (usuario_id, tipo, cantidad, saldo_resultante, recarga_id, nota, creado_por)
  values (r.usuario_id, 'recarga', p_tokens, v_saldo, p_recarga_id, p_nota, auth.uid());

  perform public.registrar_asignacion(r.usuario_id, p_tokens, v_concepto, r.monto, r.moneda, p_recarga_id, p_nota);

  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (r.usuario_id, 'Recarga aprobada', format('Se acreditaron %s tokens a tu cuenta.', p_tokens));

  return jsonb_build_object('ok', true, 'saldo', v_saldo);
end $$;

create or replace function public.asignar_tokens(p_usuario uuid, p_tokens integer, p_concepto text,
  p_nota text default null, p_monto numeric default 0, p_moneda text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_saldo integer; v_pago boolean := p_concepto in ('transferencia', 'pago_movil', 'binance_pay');
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_tokens is null or p_tokens <= 0 then raise exception 'La cantidad de tokens debe ser mayor a 0'; end if;
  if p_concepto not in ('gratuita', 'promocion', 'transferencia', 'pago_movil', 'binance_pay') then raise exception 'Concepto no válido'; end if;
  if v_pago and (coalesce(p_monto, 0) <= 0 or coalesce(trim(p_moneda), '') = '') then
    raise exception 'Indica el monto y la moneda del pago';
  end if;

  update public.perfiles set saldo_tokens = saldo_tokens + p_tokens
   where id = p_usuario returning saldo_tokens into v_saldo;
  if not found then raise exception 'Usuario no encontrado'; end if;

  insert into public.movimientos (usuario_id, tipo, cantidad, saldo_resultante, nota, creado_por)
  values (p_usuario, case when v_pago then 'recarga' else 'bono' end, p_tokens, v_saldo,
          coalesce(p_nota, case p_concepto when 'gratuita' then 'Asignación gratuita' when 'promocion' then 'Promoción' else 'Pago registrado' end),
          auth.uid());

  perform public.registrar_asignacion(p_usuario, p_tokens, p_concepto,
    case when v_pago then p_monto else 0 end, p_moneda, null, p_nota);

  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (p_usuario, 'Recibiste tokens', format('Se acreditaron %s tokens a tu cuenta.', p_tokens));
  return v_saldo;
end $$;

-- ---------------------------------------------------------------------
-- 2. Tipos de estudio y cursos
-- ---------------------------------------------------------------------
alter table public.temas add column tipo text not null default 'tema' check (tipo in ('tema', 'taller', 'curso'));
alter table public.temas add column costo_tokens integer check (costo_tokens >= 0); -- precio del curso completo

-- La vista expande t.* al crearse: se vuelve a crear para incluir las columnas nuevas
drop view public.temas_resumen;
create view public.temas_resumen with (security_invoker = true) as
select t.*,
       (select count(*) from public.videos v where v.tema_id = t.id and v.activo) as cantidad_videos
from public.temas t;
revoke all on public.temas_resumen from anon;
grant select on public.temas_resumen to authenticated;

-- Inscripción a un curso (precio único: da acceso a todos sus videos)
create table public.inscripciones (
  usuario_id        uuid not null references public.perfiles (id) on delete cascade,
  tema_id           uuid not null references public.temas (id) on delete restrict,
  tokens_consumidos integer not null default 0,
  creado_en         timestamptz not null default now(),
  primary key (usuario_id, tema_id)
);
create index inscripciones_tema_idx on public.inscripciones (tema_id);
alter table public.inscripciones enable row level security;
create policy inscripciones_leer on public.inscripciones for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.es_admin()));
revoke insert, update, delete on public.inscripciones from authenticated;
revoke all on public.inscripciones from anon;

-- ---------------------------------------------------------------------
-- 3. Evaluaciones (una por video, se responde después de verlo)
-- ---------------------------------------------------------------------
create table public.evaluaciones (
  id            uuid primary key default gen_random_uuid(),
  video_id      uuid not null unique references public.videos (id) on delete cascade,
  titulo        text not null,
  instrucciones text,
  activo        boolean not null default true,
  creado_en     timestamptz not null default now()
);
alter table public.evaluaciones enable row level security;
create policy evaluaciones_leer on public.evaluaciones for select to authenticated
  using (activo or (select public.es_admin()));
create policy evaluaciones_admin on public.evaluaciones for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));
revoke all on public.evaluaciones from anon;

-- Preguntas: solo el admin las lee directo (incluyen la respuesta correcta).
-- El estudiante las recibe sin la respuesta mediante ver_evaluacion().
create table public.evaluacion_preguntas (
  id            uuid primary key default gen_random_uuid(),
  evaluacion_id uuid not null references public.evaluaciones (id) on delete cascade,
  orden         integer not null default 0,
  tipo          text not null check (tipo in ('abierta', 'opcion')),
  enunciado     text not null,
  opciones      jsonb,     -- ["opción A", "opción B", …]
  correcta      integer,   -- posición (desde 0) de la opción correcta
  check (tipo = 'abierta' or (jsonb_typeof(opciones) = 'array' and jsonb_array_length(opciones) >= 2
                              and correcta >= 0 and correcta < jsonb_array_length(opciones)))
);
create index evaluacion_preguntas_eval_idx on public.evaluacion_preguntas (evaluacion_id);
alter table public.evaluacion_preguntas enable row level security;
create policy evaluacion_preguntas_admin on public.evaluacion_preguntas for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));
revoke all on public.evaluacion_preguntas from anon;

-- Entregas del estudiante. "respuestas" guarda una copia de cada pregunta
-- con lo respondido, para revisar aunque la evaluación cambie después.
create table public.entregas (
  id            uuid primary key default gen_random_uuid(),
  evaluacion_id uuid not null references public.evaluaciones (id) on delete restrict,
  usuario_id    uuid not null references public.perfiles (id) on delete cascade,
  intento       integer not null default 1,
  respuestas    jsonb not null,
  aciertos      integer not null default 0,
  total_opcion  integer not null default 0,
  estado        text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'repetir')),
  estrellas     integer check (estrellas between 1 and 5),
  comentario    text,
  revisado_por  uuid references public.perfiles (id) on delete set null,
  revisado_en   timestamptz,
  creado_en     timestamptz not null default now()
);
create index entregas_eval_usuario_idx on public.entregas (evaluacion_id, usuario_id);
create index entregas_usuario_idx on public.entregas (usuario_id);
create index entregas_estado_idx on public.entregas (estado);
create index entregas_revisado_por_idx on public.entregas (revisado_por);
create unique index entregas_una_pendiente on public.entregas (evaluacion_id, usuario_id) where estado = 'pendiente';
alter table public.entregas enable row level security;
create policy entregas_admin_leer on public.entregas for select to authenticated
  using ((select public.es_admin()));
revoke insert, update, delete on public.entregas from authenticated;
revoke all on public.entregas from anon;

-- ---------------------------------------------------------------------
-- 4. Acceso a videos según el tipo de estudio
-- ---------------------------------------------------------------------

-- Curso: un video se abre cuando todas las evaluaciones de los videos
-- anteriores en la secuencia están aprobadas. Temas y talleres: siempre.
create or replace function public.video_desbloqueado(p_usuario uuid, p_video uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select t.tipo <> 'curso' or not exists (
      select 1 from public.evaluaciones e
        join public.videos ve on ve.id = e.video_id
       where ve.tema_id = v.tema_id and ve.activo and e.activo and ve.orden < v.orden
         and not exists (select 1 from public.entregas en
                          where en.evaluacion_id = e.id and en.usuario_id = p_usuario and en.estado = 'aprobada'))
    from public.videos v join public.temas t on t.id = v.tema_id
   where v.id = p_video), false);
$$;
revoke all on function public.video_desbloqueado(uuid, uuid) from public, anon, authenticated;

create or replace function public.tiene_acceso(p_video_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.es_admin() or (
    ( exists (select 1 from public.accesos where usuario_id = auth.uid() and video_id = p_video_id)
      or exists (select 1 from public.videos v join public.inscripciones i on i.tema_id = v.tema_id
                  where v.id = p_video_id and i.usuario_id = auth.uid()) )
    and public.video_desbloqueado(auth.uid(), p_video_id));
$$;

-- Los videos de un curso no se compran sueltos
create or replace function public.desbloquear_video(p_video_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_costo integer; v_gratis_nuevos boolean; v_activo boolean; v_tipo text;
  v_saldo integer; v_creado timestamptz; v_dias integer; v_cobro integer;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;

  select saldo_tokens, creado_en into v_saldo, v_creado
  from public.perfiles where id = v_uid and activo for update;
  if not found then raise exception 'Usuario no disponible'; end if;

  if exists (select 1 from public.accesos where usuario_id = v_uid and video_id = p_video_id) then
    return jsonb_build_object('ok', true, 'ya_tenia_acceso', true, 'saldo', v_saldo);
  end if;

  select v.costo_tokens, v.gratis_para_nuevos, v.activo, t.tipo into v_costo, v_gratis_nuevos, v_activo, v_tipo
  from public.videos v join public.temas t on t.id = v.tema_id where v.id = p_video_id;
  if not found or not v_activo then raise exception 'Video no disponible'; end if;
  if v_tipo = 'curso' then raise exception 'Este video forma parte de un curso: inscríbete al curso para verlo'; end if;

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

-- Inscribirse a un curso: cobra el precio único y abre el acceso a sus
-- videos (los tokens se reparten entre los videos para el informe de ingresos)
create or replace function public.inscribirse_curso(p_tema_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  t public.temas; v_saldo integer; v_costo integer; v_n integer; v_base integer; v_resto integer;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  select saldo_tokens into v_saldo from public.perfiles where id = v_uid and activo for update;
  if not found then raise exception 'Usuario no disponible'; end if;

  select * into t from public.temas where id = p_tema_id;
  if not found or not t.activo or t.tipo <> 'curso' then raise exception 'Curso no disponible'; end if;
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

-- ---------------------------------------------------------------------
-- 5. Funciones de evaluaciones
-- ---------------------------------------------------------------------

-- Admin: crear o reemplazar la evaluación de un video con sus preguntas
-- p_preguntas: [{"tipo":"abierta","enunciado":"…"}, {"tipo":"opcion","enunciado":"…","opciones":["a","b"],"correcta":1}]
create or replace function public.guardar_evaluacion(p_video uuid, p_titulo text, p_instrucciones text,
  p_activo boolean, p_preguntas jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_tipo text; p jsonb; i integer := 0;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  select t.tipo into v_tipo from public.videos v join public.temas t on t.id = v.tema_id where v.id = p_video;
  if v_tipo is null then raise exception 'Video no encontrado'; end if;
  if v_tipo = 'tema' then raise exception 'Las evaluaciones son para talleres y cursos'; end if;
  if coalesce(trim(p_titulo), '') = '' then raise exception 'Escribe el título de la evaluación'; end if;
  if jsonb_typeof(p_preguntas) <> 'array' or jsonb_array_length(p_preguntas) = 0 then
    raise exception 'Agrega al menos una pregunta';
  end if;

  insert into public.evaluaciones (video_id, titulo, instrucciones, activo)
  values (p_video, trim(p_titulo), nullif(trim(coalesce(p_instrucciones, '')), ''), coalesce(p_activo, true))
  on conflict (video_id) do update set titulo = excluded.titulo, instrucciones = excluded.instrucciones, activo = excluded.activo
  returning id into v_id;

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

-- Estudiante: evaluaciones de un tema con su último resultado
create or replace function public.mis_evaluaciones(p_tema uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'video_id', e.video_id, 'titulo', e.titulo,
      'intentos', (select count(*) from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = auth.uid()),
      'aprobada', exists (select 1 from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = auth.uid() and en.estado = 'aprobada'),
      'ultima', (select jsonb_build_object('estado', en.estado, 'estrellas', en.estrellas, 'comentario', en.comentario,
                                           'creado_en', en.creado_en, 'revisado_en', en.revisado_en)
                   from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = auth.uid()
                  order by en.intento desc limit 1)
    ) order by v.orden, v.creado_en), '[]')
  from public.evaluaciones e join public.videos v on v.id = e.video_id
  where v.tema_id = p_tema and e.activo and v.activo and auth.uid() is not null;
$$;

-- Estudiante: preguntas (sin las respuestas correctas) y sus intentos
create or replace function public.ver_evaluacion(p_evaluacion uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e public.evaluaciones; v_video record;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  select * into e from public.evaluaciones where id = p_evaluacion and activo;
  if not found then raise exception 'Evaluación no disponible'; end if;
  select v.id, v.titulo, v.tema_id, t.tipo, t.nombre as tema into v_video
    from public.videos v join public.temas t on t.id = v.tema_id where v.id = e.video_id;
  if not public.tiene_acceso(e.video_id) then raise exception 'Primero debes tener acceso al video'; end if;

  return jsonb_build_object(
    'id', e.id, 'titulo', e.titulo, 'instrucciones', e.instrucciones,
    'video', jsonb_build_object('id', v_video.id, 'titulo', v_video.titulo),
    'tema', jsonb_build_object('id', v_video.tema_id, 'nombre', v_video.tema, 'tipo', v_video.tipo),
    'preguntas', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'tipo', p.tipo, 'enunciado', p.enunciado, 'opciones', p.opciones)
                                   order by p.orden) from public.evaluacion_preguntas p where p.evaluacion_id = e.id), '[]'),
    'entregas', coalesce((select jsonb_agg(jsonb_build_object('intento', en.intento, 'estado', en.estado, 'estrellas', en.estrellas,
                                   'comentario', en.comentario, 'creado_en', en.creado_en, 'revisado_en', en.revisado_en)
                                   order by en.intento desc)
                          from public.entregas en where en.evaluacion_id = e.id and en.usuario_id = auth.uid()), '[]')
  );
end $$;

-- Estudiante: enviar respuestas. p_respuestas: {"<pregunta_id>": "texto" | número de opción}
create or replace function public.enviar_evaluacion(p_evaluacion uuid, p_respuestas jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid(); e public.evaluaciones; p public.evaluacion_preguntas;
  v_resp jsonb := '[]'; v_valor jsonb; v_texto text; v_op integer;
  v_aciertos integer := 0; v_total integer := 0; v_intento integer; v_id uuid; v_nombre text; v_video text;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  select * into e from public.evaluaciones where id = p_evaluacion and activo;
  if not found then raise exception 'Evaluación no disponible'; end if;
  if not public.tiene_acceso(e.video_id) then raise exception 'Primero debes tener acceso al video'; end if;
  if exists (select 1 from public.entregas where evaluacion_id = e.id and usuario_id = v_uid and estado = 'pendiente') then
    raise exception 'Ya enviaste esta evaluación: espera la revisión';
  end if;
  if exists (select 1 from public.entregas where evaluacion_id = e.id and usuario_id = v_uid and estado = 'aprobada') then
    raise exception 'Ya aprobaste esta evaluación';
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

  select coalesce(nombre, correo) into v_nombre from public.perfiles where id = v_uid;
  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  select id, 'Evaluación por revisar', format('%s respondió "%s".', v_nombre, e.titulo)
    from public.perfiles where rol = 'admin' and activo;
  return v_id;
end $$;

-- Admin: calificar una entrega (1 a 5 estrellas) y aprobarla o pedir repetirla
create or replace function public.revisar_entrega(p_entrega uuid, p_estrellas integer, p_aprobada boolean, p_comentario text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare en public.entregas; e public.evaluaciones; v_tipo text; v_cuerpo text;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_estrellas is null or p_estrellas not between 1 and 5 then raise exception 'Califica de 1 a 5 estrellas'; end if;
  select * into en from public.entregas where id = p_entrega for update;
  if not found then raise exception 'Entrega no encontrada'; end if;
  if en.estado <> 'pendiente' then raise exception 'Esta entrega ya fue revisada'; end if;
  select * into e from public.evaluaciones where id = en.evaluacion_id;
  select t.tipo into v_tipo from public.videos v join public.temas t on t.id = v.tema_id where v.id = e.video_id;

  update public.entregas
     set estado = case when p_aprobada then 'aprobada' else 'repetir' end, estrellas = p_estrellas,
         comentario = nullif(trim(coalesce(p_comentario, '')), ''), revisado_por = auth.uid(), revisado_en = now()
   where id = p_entrega;

  v_cuerpo := format('%s %s', repeat('★', p_estrellas) || repeat('☆', 5 - p_estrellas),
    case when p_aprobada and v_tipo = 'curso' then 'Ya puedes continuar con el siguiente video.'
         when p_aprobada then '¡Buen trabajo!'
         else 'Te sugerimos repasar el video y volver a responderla.' end);
  if nullif(trim(coalesce(p_comentario, '')), '') is not null then
    v_cuerpo := v_cuerpo || ' Comentario: ' || trim(p_comentario);
  end if;
  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (en.usuario_id, case when p_aprobada then format('Aprobaste "%s"', e.titulo) else format('Repite "%s"', e.titulo) end, v_cuerpo);
end $$;

-- Admin: avance de los estudiantes de un tema, taller o curso
create or replace function public.admin_avance_tema(p_tema uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  return coalesce((select jsonb_agg(x order by x.vistos desc, x.nombre) from (
    select u.id, coalesce(u.nombre, u.correo) as nombre,
           (select count(*) from public.progreso pr join public.videos v on v.id = pr.video_id
             where pr.usuario_id = u.id and v.tema_id = p_tema and v.activo and pr.completado) as vistos,
           (select count(*) from public.entregas en join public.evaluaciones e on e.id = en.evaluacion_id
              join public.videos v on v.id = e.video_id
             where en.usuario_id = u.id and v.tema_id = p_tema and en.estado = 'aprobada') as aprobadas,
           (select count(*) from public.entregas en join public.evaluaciones e on e.id = en.evaluacion_id
              join public.videos v on v.id = e.video_id
             where en.usuario_id = u.id and v.tema_id = p_tema and en.estado = 'pendiente') as pendientes,
           (select round(avg(en.estrellas), 1) from public.entregas en join public.evaluaciones e on e.id = en.evaluacion_id
              join public.videos v on v.id = e.video_id
             where en.usuario_id = u.id and v.tema_id = p_tema and en.estrellas is not null) as estrellas
      from public.perfiles u
     where exists (select 1 from public.accesos a join public.videos v on v.id = a.video_id where a.usuario_id = u.id and v.tema_id = p_tema)
        or exists (select 1 from public.inscripciones i where i.usuario_id = u.id and i.tema_id = p_tema)
        or exists (select 1 from public.progreso pr join public.videos v on v.id = pr.video_id where pr.usuario_id = u.id and v.tema_id = p_tema)
  ) x), '[]');
end $$;

-- Resumen del panel: se agregan las evaluaciones por revisar
create or replace function public.admin_resumen()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  return jsonb_build_object(
    'recargas_pendientes', (select count(*) from public.recargas where estado = 'pendiente'),
    'evaluaciones_pendientes', (select count(*) from public.entregas where estado = 'pendiente'),
    'usuarios',            (select count(*) from public.perfiles),
    'usuarios_nuevos_7d',  (select count(*) from public.perfiles where creado_en > now() - interval '7 days'),
    'temas',               (select count(*) from public.temas where activo),
    'videos',              (select count(*) from public.videos where activo),
    'videos_sin_enlace',   (select count(*) from public.videos v where v.activo
                              and not exists (select 1 from public.videos_telegram t where t.video_id = v.id)),
    'metodos_pago',        (select count(*) from public.metodos_pago where activo),
    'tokens_acreditados',  (select coalesce(sum(cantidad), 0) from public.movimientos where tipo = 'recarga'),
    'tokens_consumidos',   (select coalesce(-sum(cantidad), 0) from public.movimientos where tipo = 'consumo'),
    'desbloqueos',         (select count(*) from public.accesos)
  );
end $$;

revoke all on function public.inscribirse_curso(uuid), public.guardar_evaluacion(uuid, text, text, boolean, jsonb),
  public.mis_evaluaciones(uuid), public.ver_evaluacion(uuid), public.enviar_evaluacion(uuid, jsonb),
  public.revisar_entrega(uuid, integer, boolean, text), public.admin_avance_tema(uuid) from public, anon;
grant execute on function public.inscribirse_curso(uuid), public.guardar_evaluacion(uuid, text, text, boolean, jsonb),
  public.mis_evaluaciones(uuid), public.ver_evaluacion(uuid), public.enviar_evaluacion(uuid, jsonb),
  public.revisar_entrega(uuid, integer, boolean, text), public.admin_avance_tema(uuid) to authenticated;
