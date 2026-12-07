-- =====================================================================
-- Panel operativo · Versión 2: central, CECOP, PMA, comunicaciones y unidades móviles
-- Se ejecuta DESPUÉS de esquema.sql, una sola vez (se puede repetir sin daño).
-- Supabase → SQL Editor → New query → pegar → Run.
--
-- Novedades:
--  · Rol «unidad»: la cuenta de una ambulancia o equipo. No ve el panel; solo su
--    servicio, a través de funciones seguras (unidad_servicio, unidad_estado,
--    unidad_posicion). No tiene acceso de lectura a ninguna tabla.
--  · Asignaciones con tiempos (activación, en camino, en lugar, traslado,
--    hospital, fin) que se rellenan solos al cambiar el estado del recurso.
--  · CECOP: situación operativa, plan, organismos, comunicados y diario de operaciones.
--  · PMA: organigrama de mando, sectores, evacuación de víctimas.
--  · Comunicaciones: malla de canales, registro de mensajes y directorio.
--  · Las cuentas nuevas (invitadas desde Supabase) reciben un perfil INACTIVO;
--    el coordinador lo activa y le da rol desde la sección «Usuarios» del panel.
-- =====================================================================

-- ---------- Roles ----------
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('coordinador', 'operador', 'consulta', 'unidad'));

-- Personal de sala (ve el panel completo). La unidad NO es personal de sala.
create or replace function public.es_sala() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() in ('coordinador', 'operador', 'consulta'), false)
$$;

-- Perfil automático (inactivo) para cada cuenta nueva
create or replace function public.nuevo_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, nombre, rol, activo)
  values (new.id, left(coalesce(split_part(new.email, '@', 1), 'Usuario nuevo'), 80), 'consulta', false)
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario after insert on auth.users for each row execute function public.nuevo_perfil();

-- Nadie puede quitarse a sí mismo el rol de coordinador ni desactivarse (evita quedarse sin administrador)
create or replace function public.proteger_perfil() returns trigger
language plpgsql as $$
begin
  if new.id = auth.uid() and (new.rol <> old.rol or new.activo <> old.activo) then
    raise exception 'No puedes cambiar tu propio rol ni desactivarte.';
  end if;
  return new;
end $$;
drop trigger if exists perfiles_proteger on public.perfiles;
create trigger perfiles_proteger before update on public.perfiles for each row execute function public.proteger_perfil();

-- ---------- Dispositivos: datos de CECOP ----------
alter table public.dispositivos add column if not exists tipo text not null default 'Preventivo';
alter table public.dispositivos drop constraint if exists dispositivos_tipo_check;
alter table public.dispositivos add constraint dispositivos_tipo_check check (tipo in ('Preventivo', 'Emergencia', 'Simulacro'));
alter table public.dispositivos add column if not exists nivel smallint not null default 0;
alter table public.dispositivos drop constraint if exists dispositivos_nivel_check;
alter table public.dispositivos add constraint dispositivos_nivel_check check (nivel between 0 and 3);
alter table public.dispositivos add column if not exists plan text check (char_length(plan) <= 160);
alter table public.dispositivos add column if not exists director text check (char_length(director) <= 80);
alter table public.dispositivos add column if not exists objetivos text check (char_length(objetivos) <= 1000);

-- ---------- Recursos: estados por fases, unidad vinculada y posición ----------
alter table public.recursos drop constraint if exists recursos_estado_check;
update public.recursos set estado = 'Activado' where estado = 'Asignado';
alter table public.recursos add constraint recursos_estado_check
  check (estado in ('Disponible', 'Activado', 'En camino', 'En lugar', 'Traslado', 'En hospital', 'Regreso', 'Fuera de servicio'));
alter table public.recursos drop constraint if exists recursos_tipo_check;
alter table public.recursos add constraint recursos_tipo_check check (tipo in (
  'SVB', 'SVA', 'SVAE', 'Equipo a pie', 'Moto', 'PMA', 'Puesto sanitario', 'Bomberos', 'Policía', 'Protección Civil', 'Mando', 'Logística', 'Otro'));
alter table public.recursos add column if not exists usuario_id uuid references auth.users (id) on delete set null;
alter table public.recursos add column if not exists sector text check (char_length(sector) <= 60);
alter table public.recursos add column if not exists estado_desde timestamptz not null default now();
alter table public.recursos add column if not exists pos_hora timestamptz;
alter table public.recursos add column if not exists pos_precision real;
alter table public.recursos add column if not exists pos_fuente text check (pos_fuente in ('Manual', 'Móvil'));
create unique index if not exists recursos_usuario_activo on public.recursos (usuario_id, dispositivo_id) where usuario_id is not null;

-- ---------- Incidencias: tipificación y datos de la llamada ----------
alter table public.incidencias drop constraint if exists incidencias_tipo_check;
alter table public.incidencias add constraint incidencias_tipo_check check (tipo in (
  'Sanitaria', 'Incendio', 'Rescate', 'Tráfico', 'Seguridad', 'Extravío', 'Meteorológica', 'Mercancías peligrosas', 'Logística', 'Información', 'Otra'));
alter table public.incidencias add column if not exists subtipo text check (char_length(subtipo) <= 60);
alter table public.incidencias add column if not exists origen text not null default 'Llamada';
alter table public.incidencias drop constraint if exists incidencias_origen_check;
alter table public.incidencias add constraint incidencias_origen_check check (origen in ('Llamada', 'Radio', 'Presencial', 'Aviso interno', 'Otro'));
alter table public.incidencias add column if not exists comunicante text check (char_length(comunicante) <= 80);   -- quién avisa (indicativo, organismo o teléfono de contacto)
alter table public.incidencias add column if not exists afectados smallint check (afectados between 0 and 9999);
alter table public.incidencias add column if not exists sector text check (char_length(sector) <= 60);

-- ---------- Asistencias: evacuación ----------
alter table public.asistencias add column if not exists salida timestamptz;
alter table public.asistencias add column if not exists sector text check (char_length(sector) <= 60);

-- ---------- SITAC: símbolos de PMA y sectorización ----------
alter table public.sitac drop constraint if exists sitac_simbolo_check;
alter table public.sitac add constraint sitac_simbolo_check check (simbolo in (
  'PMA', 'CECOP', 'Puesto de mando', 'Acceso', 'Punto de encuentro', 'Helisuperficie', 'Hospital', 'Peligro', 'Punto',
  'Área de triaje', 'Área de socorro', 'Nido de ambulancias', 'Área base', 'Centro de recepción', 'Punto de control', 'Corte de vía',
  'Zona caliente', 'Zona templada', 'Zona fría', 'Perímetro', 'Sector', 'Itinerario de evacuación'));

-- ---------- Tablas nuevas ----------
create table if not exists public.asignaciones (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  incidencia_id bigint not null references public.incidencias (id) on delete cascade,
  recurso_id bigint not null references public.recursos (id) on delete cascade,
  activado timestamptz not null default now(),
  en_camino timestamptz, en_lugar timestamptz, traslado timestamptz, en_hospital timestamptz, fin timestamptz,
  activo boolean not null default true,
  actualizado timestamptz not null default now()
);
create unique index if not exists asignaciones_una_activa on public.asignaciones (recurso_id) where activo;
create index if not exists asignaciones_disp on public.asignaciones (dispositivo_id, incidencia_id);

create table if not exists public.organismos (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  nombre text not null check (char_length(nombre) between 2 and 80),
  tipo text not null default 'Otro' check (tipo in ('Sanitario', 'Bomberos', 'Policía', 'Protección Civil', 'Administración', 'Servicios básicos', 'Voluntariado', 'Otro')),
  estado text not null default 'Alertado' check (estado in ('Alertado', 'Movilizado', 'En zona', 'Retirado')),
  enlace text check (char_length(enlace) <= 80),        -- persona o indicativo de enlace
  contacto text check (char_length(contacto) <= 60),    -- teléfono o indicativo
  canal text check (char_length(canal) <= 40),
  en_cecop boolean not null default false,
  en_pma boolean not null default false,
  hora timestamptz not null default now(),
  actualizado timestamptz not null default now()
);

create table if not exists public.comunicados (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  hora timestamptz not null default now(),
  tipo text not null default 'Organismos' check (tipo in ('Interno', 'Organismos', 'Población', 'Prensa')),
  destinatarios text check (char_length(destinatarios) <= 200),
  asunto text not null check (char_length(asunto) between 3 and 120),
  texto text not null check (char_length(texto) between 3 and 4000),
  estado text not null default 'Borrador' check (estado in ('Borrador', 'Emitido')),
  emitido timestamptz,
  actualizado timestamptz not null default now()
);

create table if not exists public.diario (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  hora timestamptz not null default now(),
  clase text not null default 'Información' check (clase in ('Situación', 'Información', 'Decisión', 'Orden', 'Solicitud')),
  texto text not null check (char_length(texto) between 2 and 1000),
  origen text check (char_length(origen) <= 80),
  destino text check (char_length(destino) <= 80),
  actualizado timestamptz not null default now()
);

create table if not exists public.puestos (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  ambito text not null default 'PMA' check (ambito in ('CECOP', 'PMA', 'Sector', 'Grupo de acción')),
  funcion text not null check (char_length(funcion) between 2 and 60),
  titular text check (char_length(titular) <= 80),
  organismo text check (char_length(organismo) <= 80),
  contacto text check (char_length(contacto) <= 60),
  canal text check (char_length(canal) <= 40),
  sector text check (char_length(sector) <= 60),
  actualizado timestamptz not null default now()
);

create table if not exists public.canales (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  nombre text not null check (char_length(nombre) between 1 and 40),
  sistema text not null default 'DMR' check (sistema in ('DMR', 'TETRA', 'Analógico', 'Telefonía', 'Otro')),
  identificador text check (char_length(identificador) <= 40),   -- grupo/TG, frecuencia o número
  uso text check (char_length(uso) <= 120),
  organismo text check (char_length(organismo) <= 80),
  actualizado timestamptz not null default now()
);

create table if not exists public.mensajes (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  hora timestamptz not null default now(),
  de text not null check (char_length(de) between 1 and 40),
  para text not null check (char_length(para) between 1 and 40),
  canal text check (char_length(canal) <= 40),
  prioridad text not null default 'Rutina' check (prioridad in ('Rutina', 'Urgente', 'Emergencia')),
  texto text not null check (char_length(texto) between 1 and 500),
  incidencia_id bigint references public.incidencias (id) on delete set null,
  actualizado timestamptz not null default now()
);

create table if not exists public.directorio (
  id bigint generated always as identity primary key,
  nombre text not null check (char_length(nombre) between 2 and 80),
  cargo text check (char_length(cargo) <= 80),
  organismo text check (char_length(organismo) <= 80),
  telefono text check (char_length(telefono) <= 30),
  indicativo text check (char_length(indicativo) <= 30),
  correo text check (char_length(correo) <= 120),
  notas text check (char_length(notas) <= 200),
  actualizado timestamptz not null default now()
);

create table if not exists public.posiciones (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  recurso_id bigint not null references public.recursos (id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  precision real,
  hora timestamptz not null default now()
);
create index if not exists posiciones_recurso on public.posiciones (recurso_id, hora desc);

-- ---------- Disparadores ----------
-- Fecha de actualización (tablas nuevas) y lógica propia de recursos
create or replace function public.al_actualizar() returns trigger
language plpgsql as $$
begin
  new.actualizado := now();
  if tg_table_name = 'incidencias' then
    if new.estado = 'Cerrada' and old.estado <> 'Cerrada' then new.cerrada := now(); end if;
    if new.estado <> 'Cerrada' then new.cerrada := null; end if;
  end if;
  if tg_table_name = 'recursos' then
    if new.estado is distinct from old.estado then new.estado_desde := now(); end if;
    -- Posición puesta a mano desde la sala
    if (new.lat is distinct from old.lat or new.lng is distinct from old.lng) and new.pos_fuente is not distinct from old.pos_fuente and new.pos_hora is not distinct from old.pos_hora then
      new.pos_fuente := 'Manual'; new.pos_hora := now(); new.pos_precision := null;
    end if;
    -- Solo el coordinador vincula cuentas de unidad
    if new.usuario_id is distinct from old.usuario_id and not public.es_coordinador() then
      raise exception 'Solo el coordinador puede vincular la cuenta de una unidad.';
    end if;
  end if;
  if tg_table_name = 'comunicados' then
    if new.estado = 'Emitido' and old.estado <> 'Emitido' then new.emitido := now(); end if;
  end if;
  return new;
end $$;

-- La bitácora no registra los movimientos de posición (serían cientos por hora)
create or replace function public.registrar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cambios jsonb := '{}'::jsonb;
  k text;
  ignorar text[] := array['actualizado', 'lat', 'lng', 'pos_hora', 'pos_precision', 'pos_fuente', 'estado_desde', 'emitido', 'cerrada'];
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      if not (k = any (ignorar)) and (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k) then
        cambios := cambios || jsonb_build_object(k, to_jsonb(new) -> k);
      end if;
    end loop;
    if cambios = '{}'::jsonb then return new; end if;
  else
    cambios := to_jsonb(new) - 'actualizado';
  end if;
  insert into public.bitacora (dispositivo_id, tabla, registro_id, accion, detalle, usuario, usuario_nombre)
  values (
    case when tg_table_name = 'dispositivos' then new.id else (to_jsonb(new) ->> 'dispositivo_id')::bigint end,
    tg_table_name, new.id, case tg_op when 'INSERT' then 'Alta' else 'Cambio' end, cambios,
    auth.uid(), (select nombre from public.perfiles where id = auth.uid())
  );
  return new;
end $$;

-- Al asignar un recurso: el recurso pasa a «Activado» y la incidencia a «En curso»
create or replace function public.al_asignar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.asignaciones where recurso_id = new.recurso_id and activo and id <> new.id) then
    raise exception 'El recurso ya está asignado a otra incidencia. Libéralo antes de reasignarlo.';
  end if;
  update public.recursos set estado = 'Activado' where id = new.recurso_id and estado <> 'Activado';
  update public.incidencias set estado = 'En curso' where id = new.incidencia_id and estado = 'Abierta';
  return new;
end $$;

-- Al cambiar el estado de un recurso: se apunta la hora en su asignación activa
create or replace function public.tiempos_asignacion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado is not distinct from old.estado then return new; end if;
  update public.asignaciones set
    en_camino   = case when new.estado = 'En camino'   and en_camino   is null then now() else en_camino end,
    en_lugar    = case when new.estado = 'En lugar'    and en_lugar    is null then now() else en_lugar end,
    traslado    = case when new.estado = 'Traslado'    and traslado    is null then now() else traslado end,
    en_hospital = case when new.estado = 'En hospital' and en_hospital is null then now() else en_hospital end,
    fin         = case when new.estado in ('Disponible', 'Regreso', 'Fuera de servicio') then now() else fin end,
    activo      = new.estado not in ('Disponible', 'Regreso', 'Fuera de servicio')
  where recurso_id = new.id and activo;
  return new;
end $$;

-- Al cerrar una incidencia se cierran sus asignaciones (los recursos los libera la sala o la unidad)
create or replace function public.al_cerrar_incidencia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'Cerrada' and old.estado <> 'Cerrada' then
    update public.asignaciones set activo = false, fin = coalesce(fin, now()) where incidencia_id = new.id and activo;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['recursos', 'incidencias', 'asistencias', 'sitac', 'vehiculos', 'asignaciones', 'organismos', 'comunicados', 'diario', 'puestos', 'canales', 'mensajes', 'directorio'] loop
    execute format('drop trigger if exists %1$s_actualizado on public.%1$s', t);
    execute format('create trigger %1$s_actualizado before update on public.%1$s for each row execute function public.al_actualizar()', t);
  end loop;
  foreach t in array array['dispositivos', 'recursos', 'incidencias', 'asistencias', 'sitac', 'vehiculos', 'repostajes', 'asignaciones', 'organismos', 'comunicados', 'diario', 'puestos', 'canales', 'mensajes', 'directorio'] loop
    execute format('drop trigger if exists %1$s_bitacora on public.%1$s', t);
    execute format('create trigger %1$s_bitacora after insert or update on public.%1$s for each row execute function public.registrar()', t);
  end loop;
end $$;
drop trigger if exists asignaciones_al_asignar on public.asignaciones;
create trigger asignaciones_al_asignar after insert on public.asignaciones for each row execute function public.al_asignar();
drop trigger if exists recursos_tiempos on public.recursos;
create trigger recursos_tiempos after update of estado on public.recursos for each row execute function public.tiempos_asignacion();
drop trigger if exists incidencias_cierre on public.incidencias;
create trigger incidencias_cierre after update of estado on public.incidencias for each row execute function public.al_cerrar_incidencia();

-- ---------- Permisos (Row Level Security) ----------
do $$
declare t text;
begin
  foreach t in array array['asignaciones', 'organismos', 'comunicados', 'diario', 'puestos', 'canales', 'mensajes', 'directorio', 'posiciones'] loop
    execute format('alter table public.%1$s enable row level security', t);
  end loop;
  -- Lectura: solo personal de sala (las unidades no leen tablas)
  foreach t in array array['dispositivos', 'recursos', 'incidencias', 'asistencias', 'bitacora', 'sitac', 'vehiculos', 'repostajes',
                           'asignaciones', 'organismos', 'comunicados', 'diario', 'puestos', 'canales', 'mensajes', 'directorio', 'posiciones'] loop
    execute format('drop policy if exists %1$s_ver on public.%1$s', t);
    execute format('create policy %1$s_ver on public.%1$s for select to authenticated using (public.es_sala())', t);
  end loop;
  -- Alta y cambios: coordinador y operador
  foreach t in array array['asignaciones', 'organismos', 'comunicados', 'diario', 'puestos', 'canales', 'mensajes', 'directorio'] loop
    execute format('drop policy if exists %1$s_alta on public.%1$s', t);
    execute format('create policy %1$s_alta on public.%1$s for insert to authenticated with check (public.puede_editar())', t);
    execute format('drop policy if exists %1$s_cambio on public.%1$s', t);
    execute format('create policy %1$s_cambio on public.%1$s for update to authenticated using (public.puede_editar()) with check (public.puede_editar())', t);
  end loop;
end $$;
-- Las posiciones solo las escribe unidad_posicion(); no hay política de alta.

-- ---------- Funciones de la web móvil (rol «unidad») ----------
-- Recurso vinculado a la cuenta que llama, en el dispositivo activo más reciente
create or replace function public.mi_recurso() returns public.recursos
language sql stable security definer set search_path = public as $$
  select r.* from public.recursos r join public.dispositivos d on d.id = r.dispositivo_id
  where r.usuario_id = auth.uid() and d.activo and public.rol_actual() is not null
  order by d.inicio desc limit 1
$$;

create or replace function public.unidad_servicio() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r public.recursos;
  a public.asignaciones;
  i public.incidencias;
  d public.dispositivos;
begin
  r := public.mi_recurso();
  if r.id is null then return null; end if;
  select * into d from public.dispositivos where id = r.dispositivo_id;
  select * into a from public.asignaciones where recurso_id = r.id and activo limit 1;
  if a.id is not null then select * into i from public.incidencias where id = a.incidencia_id; end if;
  return jsonb_build_object(
    'recurso', jsonb_build_object('id', r.id, 'indicativo', r.indicativo, 'tipo', r.tipo, 'estado', r.estado, 'estado_desde', r.estado_desde, 'canal', r.canal, 'sector', r.sector, 'pos_hora', r.pos_hora),
    'dispositivo', jsonb_build_object('id', d.id, 'nombre', d.nombre, 'nivel', d.nivel),
    'asignacion', case when a.id is null then null else jsonb_build_object('id', a.id, 'activado', a.activado, 'en_camino', a.en_camino, 'en_lugar', a.en_lugar, 'traslado', a.traslado, 'en_hospital', a.en_hospital) end,
    'incidencia', case when i.id is null then null else jsonb_build_object('id', i.id, 'tipo', i.tipo, 'subtipo', i.subtipo, 'prioridad', i.prioridad, 'lugar', i.lugar, 'descripcion', i.descripcion, 'afectados', i.afectados, 'lat', i.lat, 'lng', i.lng, 'hora', i.hora) end
  );
end $$;

create or replace function public.unidad_estado(nuevo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.recursos;
begin
  r := public.mi_recurso();
  if r.id is null then raise exception 'Esta cuenta no está vinculada a ningún recurso activo.'; end if;
  if nuevo not in ('Disponible', 'En camino', 'En lugar', 'Traslado', 'En hospital', 'Regreso', 'Fuera de servicio') then
    raise exception 'Estado no permitido desde la unidad.';
  end if;
  update public.recursos set estado = nuevo where id = r.id;
  return public.unidad_servicio();
end $$;

create or replace function public.unidad_posicion(p_lat double precision, p_lng double precision, p_precision real default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.recursos;
begin
  r := public.mi_recurso();
  if r.id is null then raise exception 'Esta cuenta no está vinculada a ningún recurso activo.'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Posición no válida.'; end if;
  update public.recursos set lat = p_lat, lng = p_lng, pos_hora = now(), pos_precision = p_precision, pos_fuente = 'Móvil' where id = r.id;
  -- Histórico de recorrido: como mucho un punto cada 15 segundos por recurso
  if not exists (select 1 from public.posiciones where recurso_id = r.id and hora > now() - interval '15 seconds') then
    insert into public.posiciones (dispositivo_id, recurso_id, lat, lng, precision) values (r.dispositivo_id, r.id, p_lat, p_lng, p_precision);
  end if;
end $$;

revoke all on function public.unidad_servicio() from public, anon;
revoke all on function public.unidad_estado(text) from public, anon;
revoke all on function public.unidad_posicion(double precision, double precision, real) from public, anon;
revoke all on function public.mi_recurso() from public, anon;
grant execute on function public.unidad_servicio() to authenticated;
grant execute on function public.unidad_estado(text) to authenticated;
grant execute on function public.unidad_posicion(double precision, double precision, real) to authenticated;

-- ---------- Tiempo real ----------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['asignaciones', 'organismos', 'comunicados', 'diario', 'puestos', 'canales', 'mensajes', 'directorio', 'repostajes', 'dispositivos'] loop
      begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; end;
    end loop;
  end if;
end $$;
