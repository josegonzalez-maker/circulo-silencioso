-- =====================================================================
-- Círculo Silencioso · Control de asignación de tokens e ingresos
-- Cada vez que un usuario recibe tokens queda un registro con su concepto
-- y el monto cobrado (0 si fue gratis). Es la base de los ingresos del mes.
-- =====================================================================

-- Método con el que el usuario dice haber pagado
alter table public.recargas add column metodo_pago text
  check (metodo_pago in ('transferencia', 'pago_movil'));
grant insert (metodo_pago) on public.recargas to authenticated;

create table public.asignaciones_tokens (
  id            uuid primary key default gen_random_uuid(),
  usuario_id    uuid references public.perfiles (id) on delete set null, -- se conserva aunque se borre el usuario
  usuario_nombre text,                                                   -- copia para el histórico
  tokens        integer not null check (tokens > 0),
  concepto      text not null check (concepto in ('transferencia', 'pago_movil', 'promocion', 'gratuita', 'bienvenida')),
  monto         numeric(14,2) not null default 0 check (monto >= 0),
  moneda        text,
  recarga_id    uuid references public.recargas (id),
  nota          text,
  creado_por    uuid references public.perfiles (id) on delete set null,
  creado_en     timestamptz not null default now(),
  check ((concepto in ('transferencia', 'pago_movil')) = (monto > 0)),
  check (monto = 0 or moneda is not null)
);
create index asignaciones_fecha_idx on public.asignaciones_tokens (creado_en);
create index asignaciones_usuario_idx on public.asignaciones_tokens (usuario_id);
create index asignaciones_recarga_idx on public.asignaciones_tokens (recarga_id);
create index asignaciones_creado_por_idx on public.asignaciones_tokens (creado_por);
create index accesos_fecha_idx on public.accesos (creado_en);

alter table public.asignaciones_tokens enable row level security;
create policy asignaciones_admin_leer on public.asignaciones_tokens for select to authenticated
  using ((select public.es_admin()));
revoke insert, update, delete on public.asignaciones_tokens from authenticated, anon;

-- Registro interno (lo usan las demás funciones)
create or replace function public.registrar_asignacion(p_usuario uuid, p_tokens integer, p_concepto text,
  p_monto numeric, p_moneda text, p_recarga uuid, p_nota text)
returns void language sql security definer set search_path = '' as $$
  insert into public.asignaciones_tokens (usuario_id, usuario_nombre, tokens, concepto, monto, moneda, recarga_id, nota, creado_por)
  select p_usuario, coalesce(p.nombre, p.correo), p_tokens, p_concepto, coalesce(p_monto, 0),
         case when coalesce(p_monto, 0) > 0 then upper(p_moneda) end, p_recarga, p_nota, auth.uid()
  from public.perfiles p where p.id = p_usuario;
$$;
revoke all on function public.registrar_asignacion(uuid, integer, text, numeric, text, uuid, text) from public, anon, authenticated;

-- Bienvenida: registrar los tokens de regalo al crear la cuenta
create or replace function public.al_crear_usuario()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_bono integer;
begin
  select tokens_bienvenida into v_bono from public.configuracion where id = 1;
  v_bono := coalesce(v_bono, 0);
  insert into public.perfiles (id, correo, nombre, saldo_tokens)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'nombre', split_part(new.email, '@', 1)), v_bono);
  if v_bono > 0 then
    insert into public.movimientos (usuario_id, tipo, cantidad, saldo_resultante, nota)
    values (new.id, 'bono', v_bono, v_bono, 'Tokens de bienvenida');
    perform public.registrar_asignacion(new.id, v_bono, 'bienvenida', 0, null, null, 'Tokens de bienvenida');
  end if;
  return new;
end $$;

-- Aprobar recarga: ahora registra el ingreso con su concepto
drop function public.aprobar_recarga(uuid, integer, text);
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
  if v_concepto not in ('transferencia', 'pago_movil') then raise exception 'Concepto no válido para un pago'; end if;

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

-- Admin: asignar tokens con concepto (gratis para pruebas, promoción, o un
-- pago recibido fuera de la app por transferencia / pago móvil)
create or replace function public.asignar_tokens(p_usuario uuid, p_tokens integer, p_concepto text,
  p_nota text default null, p_monto numeric default 0, p_moneda text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_saldo integer; v_pago boolean := p_concepto in ('transferencia', 'pago_movil');
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_tokens is null or p_tokens <= 0 then raise exception 'La cantidad de tokens debe ser mayor a 0'; end if;
  if p_concepto not in ('gratuita', 'promocion', 'transferencia', 'pago_movil') then raise exception 'Concepto no válido'; end if;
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

-- Informe de ingresos de un período (fechas inclusive)
create or replace function public.admin_reporte(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_d timestamptz := p_desde::timestamptz;
  v_h timestamptz := (p_hasta + 1)::timestamptz;
  v_moneda text;
  v_precio numeric;
  v_fuente text := 'pagos';
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta then raise exception 'Período no válido'; end if;

  select moneda_base into v_moneda from public.configuracion where id = 1;
  -- Valor de 1 token: lo que realmente se cobró por token en el período (moneda principal)
  select sum(monto) / nullif(sum(tokens), 0) into v_precio from public.asignaciones_tokens
   where monto > 0 and moneda = v_moneda and creado_en >= v_d and creado_en < v_h;
  if v_precio is null then
    select precio_por_token into v_precio from public.tabulador where moneda = v_moneda and activo;
    v_fuente := 'tabulador';
  end if;

  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta, 'moneda', v_moneda,
    'precio_token', round(coalesce(v_precio, 0), 4), 'precio_fuente', case when v_precio is null then 'ninguno' else v_fuente end,

    'ingresos', coalesce((select jsonb_agg(x order by x.moneda) from (
        select moneda, sum(monto) as monto, sum(tokens) as tokens, count(*) as operaciones
        from public.asignaciones_tokens where monto > 0 and creado_en >= v_d and creado_en < v_h
        group by moneda) x), '[]'),

    'por_concepto', coalesce((select jsonb_agg(x order by x.tokens desc) from (
        select concepto, coalesce(moneda, '') as moneda, count(*) as operaciones, sum(tokens) as tokens, sum(monto) as monto
        from public.asignaciones_tokens where creado_en >= v_d and creado_en < v_h
        group by concepto, moneda) x), '[]'),

    'mensual', coalesce((select jsonb_agg(x order by x.mes, x.moneda) from (
        select to_char(date_trunc('month', creado_en), 'YYYY-MM') as mes, coalesce(moneda, '') as moneda,
               sum(monto) as monto,
               coalesce(sum(tokens) filter (where monto > 0), 0) as tokens_pagados,
               coalesce(sum(tokens) filter (where monto = 0), 0) as tokens_gratis
        from public.asignaciones_tokens
        where creado_en >= date_trunc('month', p_hasta::timestamptz) - interval '11 months' and creado_en < v_h
        group by 1, 2) x), '[]'),

    'consumo', (select jsonb_build_object('desbloqueos', count(*), 'tokens', coalesce(sum(tokens_consumidos), 0),
                                          'usuarios', count(distinct usuario_id))
                from public.accesos where creado_en >= v_d and creado_en < v_h),

    'videos', coalesce((select jsonb_agg(x order by x.tokens desc, x.desbloqueos desc) from (
        select v.id, v.titulo, t.nombre as tema, v.costo_tokens,
               count(*) as desbloqueos, coalesce(sum(a.tokens_consumidos), 0) as tokens,
               count(*) filter (where a.tokens_consumidos = 0) as gratis
        from public.accesos a join public.videos v on v.id = a.video_id join public.temas t on t.id = v.tema_id
        where a.creado_en >= v_d and a.creado_en < v_h
        group by v.id, v.titulo, t.nombre, v.costo_tokens) x), '[]'),

    'temas', coalesce((select jsonb_agg(x order by x.tokens desc, x.desbloqueos desc) from (
        select t.id, t.nombre, count(*) as desbloqueos, coalesce(sum(a.tokens_consumidos), 0) as tokens,
               count(distinct a.usuario_id) as usuarios
        from public.accesos a join public.videos v on v.id = a.video_id join public.temas t on t.id = v.tema_id
        where a.creado_en >= v_d and a.creado_en < v_h
        group by t.id, t.nombre) x), '[]'),

    'detalle', coalesce((select jsonb_agg(x order by x.creado_en desc) from (
        select creado_en, usuario_nombre, concepto, tokens, monto, moneda, nota
        from public.asignaciones_tokens where creado_en >= v_d and creado_en < v_h
        order by creado_en desc limit 500) x), '[]')
  );
end $$;

revoke all on function public.aprobar_recarga(uuid, integer, text, text), public.asignar_tokens(uuid, integer, text, text, numeric, text),
  public.admin_reporte(date, date) from public, anon;
grant execute on function public.aprobar_recarga(uuid, integer, text, text), public.asignar_tokens(uuid, integer, text, text, numeric, text),
  public.admin_reporte(date, date) to authenticated;
