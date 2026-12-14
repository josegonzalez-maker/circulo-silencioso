-- 0.8.0 · Endurecimiento de seguridad (auditoría)

-- 1) Privilegios peligrosos que no usa la app: TRUNCATE ignora las reglas RLS.
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r', 'v', 'm') loop
    execute format('revoke truncate, references, trigger on public.%I from anon, authenticated', t.relname);
  end loop;
end $$;
revoke all on public.asignaciones_tokens from anon;

-- 2) Archivos: solo imágenes, máximo 5 MB (evita subir ejecutables, HTML o SVG con código)
update storage.buckets set file_size_limit = 5242880,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id in ('comprobantes', 'portadas');

-- 3) Un comprobante solo puede apuntar a un archivo de la carpeta del propio usuario
drop policy recargas_crear on public.recargas;
create policy recargas_crear on public.recargas for insert to authenticated
  with check (usuario_id = (select auth.uid()) and estado = 'pendiente'
              and (comprobante_path is null or comprobante_path like (select auth.uid())::text || '/%'));

-- 4) El progreso solo puede referirse a videos a los que el usuario tiene acceso
drop policy progreso_editar on public.progreso;
create policy progreso_editar on public.progreso for update to authenticated
  using (usuario_id = (select auth.uid()))
  with check (usuario_id = (select auth.uid()) and public.tiene_acceso(video_id));

-- 5) Anti suplantación (phishing): nadie que no sea administrador puede llamarse
--    "Administrador", "Soporte", "Círculo Silencioso", etc. Nombres limpios y de largo razonable.
create or replace function public.nombre_reservado(p text)
returns boolean language sql immutable set search_path = '' as $$
  select lower(translate(coalesce(p, ''), 'ÁÉÍÓÚáéíóú0134@$', 'AEIOUaeiouoieaas')) ~
    '(admin|administra|moderador|soporte|support|staff|oficial|official|sistema|circulo\s*silencioso|equipo\s*circulo)';
$$;

create or replace function public.limpiar_nombre_perfil()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.nombre is not null then
    -- quita caracteres de control e invisibles (usados para disfrazar nombres) y espacios repetidos
    new.nombre := regexp_replace(new.nombre, '[\u0001-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]', '', 'g');
    new.nombre := nullif(trim(regexp_replace(new.nombre, '\s+', ' ', 'g')), '');
    if length(new.nombre) > 60 then new.nombre := left(new.nombre, 60); end if;
  end if;
  if new.rol <> 'admin' and public.nombre_reservado(new.nombre) then
    if tg_op = 'INSERT' then
      new.nombre := null;  -- al registrarse no se bloquea la cuenta: solo se descarta el nombre
    elsif new.nombre is distinct from old.nombre then
      raise exception 'Ese nombre no está permitido: no puede parecer del equipo de Círculo Silencioso';
    else
      new.nombre := null;  -- dejó de ser administrador: se quita el nombre que parece oficial
    end if;
  end if;
  return new;
end $$;
drop trigger if exists perfiles_limpiar_nombre on public.perfiles;
create trigger perfiles_limpiar_nombre before insert or update of nombre, rol on public.perfiles
  for each row execute function public.limpiar_nombre_perfil();

-- Nombres ya existentes que suplantan al equipo (si los hubiera)
update public.perfiles set nombre = null where rol <> 'admin' and public.nombre_reservado(nombre);

-- 6) El administrador encuentra a cualquier usuario activo para escribirle (aunque no acepte mensajes)
create or replace function public.buscar_usuarios(p_texto text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_t text := trim(coalesce(p_texto, '')); v_admin boolean := public.es_admin();
begin
  if v_uid is null then raise exception 'No autenticado'; end if;
  if v_t <> '' and length(v_t) < 3 then raise exception 'Escribe al menos 3 letras del nombre'; end if;
  v_t := replace(replace(replace(v_t, '\', '\\'), '%', '\%'), '_', '\_');
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre, 'admin', x.rol = 'admin') order by x.rol = 'admin' desc, x.nombre)
    from (select p.id, coalesce(nullif(trim(p.nombre), ''), 'Usuario') as nombre, p.rol
            from public.perfiles p
           where p.activo and p.id <> v_uid
             and (case when v_t = '' then p.rol = 'admin'
                       else (p.nombre ilike '%' || v_t || '%' or (v_admin and p.correo ilike '%' || v_t || '%'))
                            and (p.acepta_mensajes or p.rol = 'admin' or v_admin) end)
             and not exists (select 1 from public.bloqueos_mensajes b where b.usuario_id = p.id and b.bloqueado_id = v_uid)
           order by p.nombre limit 10) x), '[]');
end $$;

-- 7) Restos del diagnóstico temporal del servidor de video
delete from public.sistema_kv where clave = 'diagnostico_codigo';
