-- =====================================================================
-- Panel operativo · Versión 3: recursos de todos los servicios y app de unidades
-- Se ejecuta DESPUÉS de 002_central_cecop_pma.sql (se puede repetir sin daño).
--
--  · Recursos clasificados por servicio (sanitario, bomberos, policía, Protección Civil,
--    servicios municipales…) con tipo libre dentro de cada servicio.
--  · Hora de inicio de la llamada, para medir el tiempo de gestión en la central.
--  · Acuse de recibo de la unidad en cada asignación.
--  · Mensajes entre la unidad y la sala desde la app (unidad_mensaje) y mensajes
--    de la sala a la unidad dentro de unidad_servicio.
-- =====================================================================

-- ---------- Recursos por servicio ----------
alter table public.recursos add column if not exists servicio text not null default 'Otros';
alter table public.recursos drop constraint if exists recursos_servicio_check;
alter table public.recursos add constraint recursos_servicio_check check (servicio in (
  'Sanitario', 'Bomberos', 'Policía', 'Protección Civil', 'Servicios municipales', 'Mando', 'Logística', 'Otros'));
alter table public.recursos drop constraint if exists recursos_tipo_check;
alter table public.recursos add constraint recursos_tipo_check check (char_length(tipo) between 1 and 40);
-- Si no se indica el servicio, se deduce del tipo (y se clasifican los recursos que ya existían)
create or replace function public.servicio_por_tipo(t text) returns text language sql immutable as $$
  select case
    when t in ('SVB', 'SVA', 'SVAE', 'Equipo a pie', 'Moto', 'Puesto sanitario') then 'Sanitario'
    when t = 'Bomberos' then 'Bomberos' when t = 'Policía' then 'Policía' when t = 'Protección Civil' then 'Protección Civil'
    when t in ('Mando', 'PMA') then 'Mando' when t = 'Logística' then 'Logística' else 'Otros' end
$$;
create or replace function public.deducir_servicio() returns trigger language plpgsql as $$
begin
  if new.servicio = 'Otros' then new.servicio := public.servicio_por_tipo(new.tipo); end if;
  return new;
end $$;
drop trigger if exists recursos_servicio on public.recursos;
create trigger recursos_servicio before insert on public.recursos for each row execute function public.deducir_servicio();
update public.recursos set servicio = public.servicio_por_tipo(tipo) where servicio = 'Otros';

-- ---------- Llamada ----------
alter table public.incidencias add column if not exists llamada timestamptz;   -- inicio de la llamada o del aviso
alter table public.incidencias add column if not exists telefono text check (char_length(telefono) <= 20);  -- número de devolución de llamada

-- ---------- Acuse de recibo ----------
alter table public.asignaciones add column if not exists recibido timestamptz;

-- ---------- Funciones de la app de unidades ----------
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
    'recurso', jsonb_build_object('id', r.id, 'indicativo', r.indicativo, 'servicio', r.servicio, 'tipo', r.tipo, 'estado', r.estado, 'estado_desde', r.estado_desde,
                                  'canal', r.canal, 'sector', r.sector, 'pos_hora', r.pos_hora, 'lat', r.lat, 'lng', r.lng),
    'dispositivo', jsonb_build_object('id', d.id, 'nombre', d.nombre, 'nivel', d.nivel, 'tipo', d.tipo),
    'asignacion', case when a.id is null then null else jsonb_build_object('id', a.id, 'activado', a.activado, 'recibido', a.recibido, 'en_camino', a.en_camino,
                                  'en_lugar', a.en_lugar, 'traslado', a.traslado, 'en_hospital', a.en_hospital) end,
    'incidencia', case when i.id is null then null else jsonb_build_object('id', i.id, 'tipo', i.tipo, 'subtipo', i.subtipo, 'prioridad', i.prioridad, 'lugar', i.lugar,
                                  'descripcion', i.descripcion, 'afectados', i.afectados, 'lat', i.lat, 'lng', i.lng, 'hora', i.hora, 'sector', i.sector) end,
    -- Otros recursos asignados a la misma incidencia
    'companeros', coalesce((select jsonb_agg(jsonb_build_object('indicativo', r2.indicativo, 'servicio', r2.servicio, 'estado', r2.estado, 'lat', r2.lat, 'lng', r2.lng) order by r2.indicativo)
                            from public.asignaciones a2 join public.recursos r2 on r2.id = a2.recurso_id
                            where i.id is not null and a2.incidencia_id = i.id and a2.activo and a2.recurso_id <> r.id), '[]'::jsonb),
    -- Últimos mensajes de la sala a esta unidad (o a todas) y de esta unidad a la sala
    'mensajes', coalesce((select jsonb_agg(m order by m.hora desc) from (
                            select id, hora, de, para, texto, prioridad from public.mensajes
                            where dispositivo_id = r.dispositivo_id and (para in (r.indicativo, 'Todas las unidades') or de = r.indicativo)
                            order by hora desc limit 30) m), '[]'::jsonb)
  );
end $$;

create or replace function public.unidad_recibido() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.recursos;
begin
  r := public.mi_recurso();
  if r.id is null then raise exception 'Esta cuenta no está vinculada a ningún recurso activo.'; end if;
  update public.asignaciones set recibido = coalesce(recibido, now()) where recurso_id = r.id and activo;
  return public.unidad_servicio();
end $$;

create or replace function public.unidad_mensaje(p_texto text, p_prioridad text default 'Rutina') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.recursos;
  inc bigint;
begin
  r := public.mi_recurso();
  if r.id is null then raise exception 'Esta cuenta no está vinculada a ningún recurso activo.'; end if;
  if p_texto is null or char_length(trim(p_texto)) = 0 or char_length(p_texto) > 500 then raise exception 'El mensaje debe tener entre 1 y 500 caracteres.'; end if;
  if p_prioridad not in ('Rutina', 'Urgente', 'Emergencia') then raise exception 'Prioridad no válida.'; end if;
  select incidencia_id into inc from public.asignaciones where recurso_id = r.id and activo limit 1;
  insert into public.mensajes (dispositivo_id, de, para, canal, prioridad, texto, incidencia_id)
  values (r.dispositivo_id, r.indicativo, 'Sala', 'App', p_prioridad, trim(p_texto), inc);
  return public.unidad_servicio();
end $$;

revoke all on function public.unidad_recibido() from public, anon;
revoke all on function public.unidad_mensaje(text, text) from public, anon;
grant execute on function public.unidad_recibido() to authenticated;
grant execute on function public.unidad_mensaje(text, text) to authenticated;
