-- =====================================================================
-- Círculo Silencioso · Esquema inicial
-- Usuarios, tokens, temas, videos, recargas, accesos, progreso,
-- paquetes, promociones, tabulador y notificaciones.
-- =====================================================================

-- ---------- Configuración general (una sola fila) ----------
create table public.configuracion (
  id                  smallint primary key default 1 check (id = 1),
  moneda_base         text    not null default 'VES',
  tokens_bienvenida   integer not null default 0 check (tokens_bienvenida >= 0),
  dias_usuario_nuevo  integer not null default 7 check (dias_usuario_nuevo >= 0),
  datos_bancarios     text,          -- texto que verá el usuario al recargar
  actualizado_en      timestamptz not null default now()
);
insert into public.configuracion (id) values (1);

-- ---------- Perfiles de usuario ----------
create table public.perfiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  correo        text not null,
  nombre        text,
  rol           text not null default 'usuario' check (rol in ('usuario', 'admin')),
  saldo_tokens  integer not null default 0 check (saldo_tokens >= 0),
  token_push    text,                -- token FCM para notificaciones
  activo        boolean not null default true,
  creado_en     timestamptz not null default now()
);

-- ---------- Tabulador: precio del token por moneda ----------
create table public.tabulador (
  id               uuid primary key default gen_random_uuid(),
  moneda           text not null,
  precio_por_token numeric(14,4) not null check (precio_por_token > 0),
  activo           boolean not null default true,
  creado_en        timestamptz not null default now()
);
create unique index tabulador_moneda_activa on public.tabulador (moneda) where activo;

-- ---------- Paquetes de tokens ----------
create table public.paquetes (
  id               uuid primary key default gen_random_uuid(),
  nombre           text not null,
  descripcion      text,
  tokens           integer not null check (tokens > 0),
  tokens_bono      integer not null default 0 check (tokens_bono >= 0),
  precio           numeric(14,2) not null check (precio >= 0),
  moneda           text not null,
  orden            integer not null default 0,
  activo           boolean not null default true,
  creado_en        timestamptz not null default now()
);

-- ---------- Promociones y descuentos ----------
create table public.promociones (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null,
  descripcion    text,
  tipo           text not null check (tipo in ('descuento_pct', 'tokens_extra')),
  valor          numeric(10,2) not null check (valor > 0),
  codigo         text unique,          -- opcional: código que escribe el usuario
  solo_nuevos    boolean not null default false,
  inicia_en      timestamptz,
  termina_en     timestamptz,
  activo         boolean not null default true,
  creado_en      timestamptz not null default now()
);

-- ---------- Temas / cursos ----------
create table public.temas (
  id           uuid primary key default gen_random_uuid(),
  nombre       text not null,
  descripcion  text,
  portada_url  text,
  orden        integer not null default 0,
  activo       boolean not null default true,
  creado_en    timestamptz not null default now()
);

-- ---------- Videos (datos visibles para el usuario) ----------
create table public.videos (
  id                  uuid primary key default gen_random_uuid(),
  tema_id             uuid not null references public.temas (id) on delete restrict,
  titulo              text not null,
  descripcion         text,
  miniatura_url       text,
  duracion_seg        integer check (duracion_seg >= 0),
  costo_tokens        integer not null default 0 check (costo_tokens >= 0), -- 0 = gratis
  gratis_para_nuevos  boolean not null default false,
  orden               integer not null default 0,
  activo              boolean not null default true,
  creado_en           timestamptz not null default now()
);
create index videos_tema_idx on public.videos (tema_id);

-- ---------- Referencia del video en Telegram (solo admin / servidor) ----------
create table public.videos_telegram (
  video_id             uuid primary key references public.videos (id) on delete cascade,
  telegram_chat_id     bigint not null,
  telegram_message_id  bigint not null,
  telegram_file_id     text,
  tamano_bytes         bigint,
  creado_en            timestamptz not null default now()
);

-- ---------- Recargas (pagos reportados por el usuario) ----------
create table public.recargas (
  id                  uuid primary key default gen_random_uuid(),
  usuario_id          uuid not null references public.perfiles (id) on delete cascade,
  paquete_id          uuid references public.paquetes (id),
  promocion_id        uuid references public.promociones (id),
  monto               numeric(14,2) not null check (monto > 0),
  moneda              text not null,
  banco               text,
  referencia          text not null,
  fecha_pago          date not null,
  comprobante_path    text,           -- ruta en el bucket "comprobantes"
  tokens_solicitados  integer check (tokens_solicitados >= 0),
  tokens_asignados    integer check (tokens_asignados >= 0),
  estado              text not null default 'pendiente'
                      check (estado in ('pendiente', 'aprobada', 'rechazada')),
  nota_admin          text,
  revisado_por        uuid references public.perfiles (id),
  revisado_en         timestamptz,
  creado_en           timestamptz not null default now()
);
create index recargas_usuario_idx on public.recargas (usuario_id);
create index recargas_estado_idx  on public.recargas (estado);

-- ---------- Accesos: videos desbloqueados (permanentes) ----------
create table public.accesos (
  usuario_id         uuid not null references public.perfiles (id) on delete cascade,
  video_id           uuid not null references public.videos (id) on delete restrict,
  tokens_consumidos  integer not null default 0,
  creado_en          timestamptz not null default now(),
  primary key (usuario_id, video_id)
);
create index accesos_video_idx on public.accesos (video_id);

-- ---------- Progreso de visualización ----------
create table public.progreso (
  usuario_id      uuid not null references public.perfiles (id) on delete cascade,
  video_id        uuid not null references public.videos (id) on delete cascade,
  segundos_vistos integer not null default 0 check (segundos_vistos >= 0),
  completado      boolean not null default false,
  actualizado_en  timestamptz not null default now(),
  primary key (usuario_id, video_id)
);
create index progreso_video_idx on public.progreso (video_id);

-- ---------- Movimientos de tokens (auditoría) ----------
create table public.movimientos (
  id                uuid primary key default gen_random_uuid(),
  usuario_id        uuid not null references public.perfiles (id) on delete cascade,
  tipo              text not null check (tipo in ('recarga', 'consumo', 'bono', 'ajuste')),
  cantidad          integer not null,           -- + suma, - resta
  saldo_resultante  integer not null,
  recarga_id        uuid references public.recargas (id),
  video_id          uuid references public.videos (id),
  nota              text,
  creado_por        uuid references public.perfiles (id),
  creado_en         timestamptz not null default now()
);
create index movimientos_usuario_idx on public.movimientos (usuario_id);
create index movimientos_recarga_idx on public.movimientos (recarga_id);
create index movimientos_video_idx   on public.movimientos (video_id);
create index movimientos_creado_por_idx on public.movimientos (creado_por);
create index recargas_revisado_por_idx on public.recargas (revisado_por);
create index recargas_paquete_idx   on public.recargas (paquete_id);
create index recargas_promocion_idx on public.recargas (promocion_id);

-- ---------- Notificaciones dentro de la app ----------
create table public.notificaciones (
  id          uuid primary key default gen_random_uuid(),
  usuario_id  uuid references public.perfiles (id) on delete cascade, -- null = para todos
  titulo      text not null,
  cuerpo      text,
  leida       boolean not null default false,
  creado_en   timestamptz not null default now()
);
create index notificaciones_usuario_idx on public.notificaciones (usuario_id);

-- ---------- Vista: temas con cantidad de videos ----------
create view public.temas_resumen with (security_invoker = true) as
select t.*,
       (select count(*) from public.videos v where v.tema_id = t.id and v.activo) as cantidad_videos
from public.temas t;

-- =====================================================================
-- Funciones
-- =====================================================================

create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and rol = 'admin' and activo);
$$;

-- Al registrarse: crear perfil y dar tokens de bienvenida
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
  end if;
  return new;
end $$;

create trigger al_crear_usuario
after insert on auth.users
for each row execute function public.al_crear_usuario();

-- Usuario: desbloquear un video con sus tokens (permanente)
create or replace function public.desbloquear_video(p_video_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_costo integer; v_gratis_nuevos boolean; v_activo boolean;
  v_saldo integer; v_creado timestamptz; v_dias integer; v_cobro integer;
begin
  if v_uid is null then raise exception 'No autenticado'; end if;

  select saldo_tokens, creado_en into v_saldo, v_creado
  from public.perfiles where id = v_uid and activo for update;
  if not found then raise exception 'Usuario no disponible'; end if;

  if exists (select 1 from public.accesos where usuario_id = v_uid and video_id = p_video_id) then
    return jsonb_build_object('ok', true, 'ya_tenia_acceso', true, 'saldo', v_saldo);
  end if;

  select costo_tokens, gratis_para_nuevos, activo into v_costo, v_gratis_nuevos, v_activo
  from public.videos where id = p_video_id;
  if not found or not v_activo then raise exception 'Video no disponible'; end if;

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

-- ¿El usuario actual puede ver este video? (lo usará el servidor de streaming)
create or replace function public.tiene_acceso(p_video_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.es_admin()
      or exists (select 1 from public.accesos where usuario_id = auth.uid() and video_id = p_video_id);
$$;

-- Admin: aprobar una recarga y acreditar tokens
create or replace function public.aprobar_recarga(p_recarga_id uuid, p_tokens integer, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_usuario uuid; v_estado text; v_saldo integer;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_tokens is null or p_tokens <= 0 then raise exception 'La cantidad de tokens debe ser mayor a 0'; end if;

  select usuario_id, estado into v_usuario, v_estado from public.recargas where id = p_recarga_id for update;
  if not found then raise exception 'Recarga no encontrada'; end if;
  if v_estado <> 'pendiente' then raise exception 'La recarga ya fue procesada'; end if;

  update public.recargas
     set estado = 'aprobada', tokens_asignados = p_tokens, nota_admin = p_nota,
         revisado_por = auth.uid(), revisado_en = now()
   where id = p_recarga_id;

  update public.perfiles set saldo_tokens = saldo_tokens + p_tokens
   where id = v_usuario returning saldo_tokens into v_saldo;

  insert into public.movimientos (usuario_id, tipo, cantidad, saldo_resultante, recarga_id, nota, creado_por)
  values (v_usuario, 'recarga', p_tokens, v_saldo, p_recarga_id, p_nota, auth.uid());

  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (v_usuario, 'Recarga aprobada', format('Se acreditaron %s tokens a tu cuenta.', p_tokens));

  return jsonb_build_object('ok', true, 'saldo', v_saldo);
end $$;

-- Admin: rechazar una recarga
create or replace function public.rechazar_recarga(p_recarga_id uuid, p_nota text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_usuario uuid;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  update public.recargas
     set estado = 'rechazada', nota_admin = p_nota, revisado_por = auth.uid(), revisado_en = now()
   where id = p_recarga_id and estado = 'pendiente'
  returning usuario_id into v_usuario;
  if v_usuario is null then raise exception 'Recarga no encontrada o ya procesada'; end if;
  insert into public.notificaciones (usuario_id, titulo, cuerpo)
  values (v_usuario, 'Recarga rechazada', coalesce(p_nota, 'Revisa los datos de tu pago.'));
end $$;

-- Admin: sumar o restar tokens manualmente (bonos, correcciones)
create or replace function public.ajustar_tokens(p_usuario uuid, p_cantidad integer, p_nota text)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_saldo integer;
begin
  if not public.es_admin() then raise exception 'Solo administradores'; end if;
  if p_cantidad = 0 then raise exception 'La cantidad no puede ser 0'; end if;
  update public.perfiles set saldo_tokens = saldo_tokens + p_cantidad
   where id = p_usuario returning saldo_tokens into v_saldo;
  if not found then raise exception 'Usuario no encontrado'; end if;
  insert into public.movimientos (usuario_id, tipo, cantidad, saldo_resultante, nota, creado_por)
  values (p_usuario, case when p_cantidad > 0 then 'bono' else 'ajuste' end, p_cantidad, v_saldo, p_nota, auth.uid());
  return v_saldo;
end $$;

-- Permisos de ejecución
revoke all on function public.al_crear_usuario() from public, anon, authenticated;
revoke all on function public.es_admin(), public.desbloquear_video(uuid), public.tiene_acceso(uuid),
  public.aprobar_recarga(uuid, integer, text), public.rechazar_recarga(uuid, text),
  public.ajustar_tokens(uuid, integer, text) from public, anon;
grant execute on function public.es_admin(), public.desbloquear_video(uuid), public.tiene_acceso(uuid),
  public.aprobar_recarga(uuid, integer, text), public.rechazar_recarga(uuid, text),
  public.ajustar_tokens(uuid, integer, text) to authenticated;

-- =====================================================================
-- Seguridad a nivel de fila (RLS)
-- =====================================================================
alter table public.configuracion   enable row level security;
alter table public.perfiles        enable row level security;
alter table public.tabulador       enable row level security;
alter table public.paquetes        enable row level security;
alter table public.promociones     enable row level security;
alter table public.temas           enable row level security;
alter table public.videos          enable row level security;
alter table public.videos_telegram enable row level security;
alter table public.recargas        enable row level security;
alter table public.accesos         enable row level security;
alter table public.progreso        enable row level security;
alter table public.movimientos     enable row level security;
alter table public.notificaciones  enable row level security;

-- Nada para usuarios anónimos
revoke all on all tables in schema public from anon;

-- Configuración: todos leen, admin edita
create policy config_leer   on public.configuracion for select to authenticated using (true);
create policy config_editar on public.configuracion for update to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

-- Perfiles: cada quien ve el suyo; admin ve todos. Solo nombre y token_push editables.
create policy perfiles_leer on public.perfiles for select to authenticated
  using (id = (select auth.uid()) or (select public.es_admin()));
create policy perfiles_editar_propio on public.perfiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke insert, update, delete on public.perfiles from authenticated;
grant update (nombre, token_push) on public.perfiles to authenticated;

-- Catálogo (tabulador, paquetes, promociones, temas, videos): leer activos, admin gestiona
create policy tabulador_leer on public.tabulador for select to authenticated
  using (activo or (select public.es_admin()));
create policy tabulador_admin on public.tabulador for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

create policy paquetes_leer on public.paquetes for select to authenticated
  using (activo or (select public.es_admin()));
create policy paquetes_admin on public.paquetes for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

create policy promociones_leer on public.promociones for select to authenticated
  using ((activo and codigo is null) or (select public.es_admin()));
create policy promociones_admin on public.promociones for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

create policy temas_leer on public.temas for select to authenticated
  using (activo or (select public.es_admin()));
create policy temas_admin on public.temas for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

create policy videos_leer on public.videos for select to authenticated
  using (activo or (select public.es_admin()));
create policy videos_admin on public.videos for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

-- Referencias de Telegram: solo admin (el servidor usa la service role)
create policy videos_telegram_admin on public.videos_telegram for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

-- Recargas: el usuario crea y ve las suyas; el admin las procesa con funciones
create policy recargas_leer on public.recargas for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.es_admin()));
create policy recargas_crear on public.recargas for insert to authenticated
  with check (usuario_id = (select auth.uid()) and estado = 'pendiente');
revoke insert, update, delete on public.recargas from authenticated;
grant insert (usuario_id, paquete_id, promocion_id, monto, moneda, banco, referencia,
              fecha_pago, comprobante_path, tokens_solicitados) on public.recargas to authenticated;

-- Accesos y movimientos: solo lectura (se escriben por funciones)
create policy accesos_leer on public.accesos for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.es_admin()));
revoke insert, update, delete on public.accesos from authenticated;

create policy movimientos_leer on public.movimientos for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.es_admin()));
revoke insert, update, delete on public.movimientos from authenticated;

-- Progreso: cada usuario gestiona el suyo, solo de videos a los que tiene acceso
create policy progreso_leer on public.progreso for select to authenticated
  using (usuario_id = (select auth.uid()) or (select public.es_admin()));
create policy progreso_crear on public.progreso for insert to authenticated
  with check (usuario_id = (select auth.uid()) and public.tiene_acceso(video_id));
create policy progreso_editar on public.progreso for update to authenticated
  using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()));

-- Notificaciones: el usuario ve las suyas y las generales; marca como leídas
create policy notificaciones_leer on public.notificaciones for select to authenticated
  using (usuario_id = (select auth.uid()) or usuario_id is null or (select public.es_admin()));
create policy notificaciones_admin_crear on public.notificaciones for insert to authenticated
  with check ((select public.es_admin()));
create policy notificaciones_marcar on public.notificaciones for update to authenticated
  using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()));
revoke update on public.notificaciones from authenticated;
grant update (leida) on public.notificaciones to authenticated;
grant insert on public.notificaciones to authenticated;

-- =====================================================================
-- Almacenamiento: comprobantes (privado) y portadas (público)
-- =====================================================================
insert into storage.buckets (id, name, public)
values ('comprobantes', 'comprobantes', false), ('portadas', 'portadas', true)
on conflict (id) do nothing;

create policy comprobantes_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'comprobantes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy comprobantes_leer on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes'
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.es_admin())));

create policy portadas_admin_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'portadas' and (select public.es_admin()));
create policy portadas_admin_editar on storage.objects for update to authenticated
  using (bucket_id = 'portadas' and (select public.es_admin()));
create policy portadas_admin_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'portadas' and (select public.es_admin()));
