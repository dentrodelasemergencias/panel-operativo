-- =====================================================================
-- Panel operativo de dispositivos · Esquema de base de datos (Supabase)
-- Ejecutar una sola vez en Supabase → SQL Editor → New query → Run.
--
-- Principios:
--  · Sin filiaciones: los pacientes se registran solo por número de tarjeta
--    de triaje, color, hora y destino. No hay campos para nombre, DNI,
--    teléfono, edad ni diagnóstico.
--  · Permisos en el servidor (Row Level Security): aunque alguien manipule
--    la aplicación, la base de datos solo deja hacer lo que su rol permite.
--  · Nadie se registra solo: las cuentas las crea el coordinador desde
--    Supabase (Authentication → Users → Add user) y después se les asigna rol.
--  · Todo cambio queda en la bitácora, con usuario y hora, sin poder borrarse.
-- =====================================================================

-- ---------- Perfiles y roles ----------
create table if not exists public.perfiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nombre text not null check (char_length(nombre) between 2 and 80),
  rol text not null default 'consulta' check (rol in ('coordinador', 'operador', 'consulta')),
  activo boolean not null default true,
  creado timestamptz not null default now()
);

-- Rol de quien hace la petición (null si no tiene perfil activo)
create or replace function public.rol_actual() returns text
language sql stable security definer set search_path = public as $$
  select rol from public.perfiles where id = auth.uid() and activo
$$;

create or replace function public.puede_editar() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() in ('coordinador', 'operador'), false)
$$;

create or replace function public.es_coordinador() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() = 'coordinador', false)
$$;

-- ---------- Dispositivos (eventos o servicios) ----------
create table if not exists public.dispositivos (
  id bigint generated always as identity primary key,
  nombre text not null check (char_length(nombre) between 3 and 120),
  lugar text,
  inicio timestamptz not null default now(),
  fin timestamptz,
  activo boolean not null default true,
  creado timestamptz not null default now()
);

-- ---------- Recursos (unidades, equipos, puestos) ----------
create table if not exists public.recursos (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  indicativo text not null check (char_length(indicativo) between 1 and 30),
  tipo text not null check (tipo in ('SVB', 'SVA', 'SVAE', 'Equipo a pie', 'Moto', 'PMA', 'Puesto sanitario', 'Logística', 'Otro')),
  estado text not null default 'Disponible' check (estado in ('Disponible', 'Asignado', 'En lugar', 'Traslado', 'Fuera de servicio')),
  ubicacion text check (char_length(ubicacion) <= 120),
  dotacion text check (char_length(dotacion) <= 200),   -- p. ej. «2 TES» o indicativos del personal, no datos personales sensibles
  canal text check (char_length(canal) <= 40),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  vehiculo_id bigint,
  actualizado timestamptz not null default now(),
  unique (dispositivo_id, indicativo)
);

-- ---------- Incidencias ----------
create table if not exists public.incidencias (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  hora timestamptz not null default now(),
  lugar text not null check (char_length(lugar) between 2 and 120),
  tipo text not null check (tipo in ('Sanitaria', 'Seguridad', 'Extravío', 'Incendio', 'Logística', 'Información', 'Otra')),
  prioridad smallint not null default 2 check (prioridad between 1 and 3),  -- 1 alta, 2 media, 3 baja
  descripcion text check (char_length(descripcion) <= 500),                 -- sin nombres ni datos de salud identificativos
  recurso_id bigint references public.recursos (id) on delete set null,
  estado text not null default 'Abierta' check (estado in ('Abierta', 'En curso', 'Cerrada')),
  cerrada timestamptz,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  actualizado timestamptz not null default now()
);

-- ---------- Asistencias (sin filiación) ----------
create table if not exists public.asistencias (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  incidencia_id bigint references public.incidencias (id) on delete set null,
  tarjeta text not null check (tarjeta ~ '^[A-Za-z0-9-]{1,20}$'),            -- número de la tarjeta de triaje
  color text not null check (color in ('Rojo', 'Amarillo', 'Verde', 'Negro')),
  hora timestamptz not null default now(),
  destino text not null default 'Pendiente' check (destino in ('Pendiente', 'Alta in situ', 'Traslado', 'Rechaza asistencia', 'Exitus')),
  hospital text check (char_length(hospital) <= 80),
  recurso_id bigint references public.recursos (id) on delete set null,
  actualizado timestamptz not null default now(),
  unique (dispositivo_id, tarjeta)
);


-- ---------- SITAC: elementos dibujados sobre el mapa ----------
create table if not exists public.sitac (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  clase text not null check (clase in ('PMA', 'Punto', 'Zona', 'Línea')),
  simbolo text not null default 'Punto' check (simbolo in ('PMA', 'CECOP', 'Acceso', 'Punto de encuentro', 'Helisuperficie', 'Hospital', 'Peligro', 'Punto', 'Zona caliente', 'Zona templada', 'Zona fría', 'Perímetro', 'Itinerario de evacuación', 'Corte de vía')),
  nombre text check (char_length(nombre) <= 80),
  geometria jsonb not null,   -- GeoJSON (Point, Polygon o LineString) en WGS84
  visible boolean not null default true,
  actualizado timestamptz not null default now()
);

-- ---------- Flota (no depende de un dispositivo) ----------
create table if not exists public.vehiculos (
  id bigint generated always as identity primary key,
  indicativo text not null unique check (char_length(indicativo) between 1 and 30),
  matricula text unique check (char_length(matricula) <= 12),
  tipo text not null check (tipo in ('SVB', 'SVA', 'SVAE', 'Transporte programado', 'Vehículo de intervención', 'Logística', 'Otro')),
  estado text not null default 'Operativo' check (estado in ('Operativo', 'En servicio', 'En taller', 'Baja')),
  km integer check (km >= 0),
  itv date,
  seguro date,
  notas text check (char_length(notas) <= 300),
  actualizado timestamptz not null default now()
);

create table if not exists public.repostajes (
  id bigint generated always as identity primary key,
  vehiculo_id bigint not null references public.vehiculos (id) on delete cascade,
  fecha timestamptz not null default now(),
  litros numeric(6,2) not null check (litros > 0 and litros < 500),
  importe numeric(8,2) check (importe >= 0),
  km integer check (km >= 0),
  registrado_por uuid default auth.uid()
);

alter table public.recursos drop constraint if exists recursos_vehiculo_fk;
alter table public.recursos add constraint recursos_vehiculo_fk foreign key (vehiculo_id) references public.vehiculos (id) on delete set null;

-- ---------- Bitácora (solo lectura para todos; la escriben los disparadores) ----------
create table if not exists public.bitacora (
  id bigint generated always as identity primary key,
  dispositivo_id bigint,
  tabla text not null,
  registro_id bigint,
  accion text not null,
  detalle jsonb,
  usuario uuid default auth.uid(),
  usuario_nombre text,
  hora timestamptz not null default now()
);

create index if not exists recursos_disp on public.recursos (dispositivo_id);
create index if not exists incidencias_disp on public.incidencias (dispositivo_id, estado);
create index if not exists asistencias_disp on public.asistencias (dispositivo_id);
create index if not exists bitacora_disp on public.bitacora (dispositivo_id, hora desc);

-- Fecha de actualización y hora de cierre automáticas
create or replace function public.al_actualizar() returns trigger
language plpgsql as $$
begin
  new.actualizado := now();
  if tg_table_name = 'incidencias' then
    if new.estado = 'Cerrada' and old.estado <> 'Cerrada' then new.cerrada := now(); end if;
    if new.estado <> 'Cerrada' then new.cerrada := null; end if;
  end if;
  return new;
end $$;

-- Registro en la bitácora de cada alta y cambio
create or replace function public.registrar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cambios jsonb := '{}'::jsonb;
  k text;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      if k <> 'actualizado' and (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k) then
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

do $$
declare t text;
begin
  foreach t in array array['recursos', 'incidencias', 'asistencias', 'sitac', 'vehiculos'] loop
    execute format('drop trigger if exists %1$s_actualizado on public.%1$s', t);
    execute format('create trigger %1$s_actualizado before update on public.%1$s for each row execute function public.al_actualizar()', t);
  end loop;
  foreach t in array array['dispositivos', 'recursos', 'incidencias', 'asistencias', 'sitac', 'vehiculos', 'repostajes'] loop
    execute format('drop trigger if exists %1$s_bitacora on public.%1$s', t);
    execute format('create trigger %1$s_bitacora after insert or update on public.%1$s for each row execute function public.registrar()', t);
  end loop;
end $$;

-- ---------- Permisos (Row Level Security) ----------
alter table public.perfiles enable row level security;
alter table public.dispositivos enable row level security;
alter table public.recursos enable row level security;
alter table public.incidencias enable row level security;
alter table public.asistencias enable row level security;
alter table public.bitacora enable row level security;
alter table public.sitac enable row level security;
alter table public.vehiculos enable row level security;
alter table public.repostajes enable row level security;

-- Perfiles: cada uno ve el suyo; el coordinador ve y gestiona todos
drop policy if exists perfiles_ver on public.perfiles;
create policy perfiles_ver on public.perfiles for select to authenticated
  using (id = auth.uid() or public.es_coordinador());
drop policy if exists perfiles_gestion on public.perfiles;
create policy perfiles_gestion on public.perfiles for update to authenticated
  using (public.es_coordinador()) with check (public.es_coordinador());

-- Lectura: cualquier usuario con perfil activo
do $$
declare t text;
begin
  foreach t in array array['dispositivos', 'recursos', 'incidencias', 'asistencias', 'bitacora', 'sitac', 'vehiculos', 'repostajes'] loop
    execute format('drop policy if exists %1$s_ver on public.%1$s', t);
    execute format('create policy %1$s_ver on public.%1$s for select to authenticated using (public.rol_actual() is not null)', t);
  end loop;
  -- Alta y cambios: coordinador y operador
  foreach t in array array['recursos', 'incidencias', 'asistencias', 'sitac', 'repostajes'] loop
    execute format('drop policy if exists %1$s_alta on public.%1$s', t);
    execute format('create policy %1$s_alta on public.%1$s for insert to authenticated with check (public.puede_editar())', t);
    execute format('drop policy if exists %1$s_cambio on public.%1$s', t);
    execute format('create policy %1$s_cambio on public.%1$s for update to authenticated using (public.puede_editar()) with check (public.puede_editar())', t);
  end loop;
end $$;

-- Dispositivos: solo el coordinador los crea y modifica
drop policy if exists dispositivos_alta on public.dispositivos;
create policy dispositivos_alta on public.dispositivos for insert to authenticated with check (public.es_coordinador());
drop policy if exists dispositivos_cambio on public.dispositivos;
create policy dispositivos_cambio on public.dispositivos for update to authenticated
  using (public.es_coordinador()) with check (public.es_coordinador());

-- Flota: altas y cambios de vehículos, solo el coordinador (los operadores registran repostajes)
drop policy if exists vehiculos_alta on public.vehiculos;
create policy vehiculos_alta on public.vehiculos for insert to authenticated with check (public.es_coordinador());
drop policy if exists vehiculos_cambio on public.vehiculos;
create policy vehiculos_cambio on public.vehiculos for update to authenticated using (public.es_coordinador()) with check (public.es_coordinador());

-- Nadie borra desde la aplicación (no hay políticas de DELETE) y nadie escribe en la bitácora directamente.

-- ---------- Tiempo real (la pantalla se actualiza sola) ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.recursos; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.incidencias; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.asistencias; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.bitacora; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.sitac; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.vehiculos; exception when duplicate_object then null; end;
  end if;
end $$;
