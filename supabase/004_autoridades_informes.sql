-- =====================================================================
-- Panel operativo · Versión 4: app de autoridades e informes de intervención
-- Se ejecuta DESPUÉS de 003_servicios_unidades.sql (se puede repetir sin daño).
--
--  · Rol «autoridad» (dirección del plan, alcaldía, jefes de servicio): ve todo en directo
--    y puede cambiar la situación operativa y los objetivos, emitir comunicados, anotar
--    decisiones y órdenes en el diario y enviar mensajes. No crea incidencias ni mueve recursos.
--  · Informes de intervención: cada unidad envía desde su app el resultado de su servicio.
-- =====================================================================

alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('coordinador', 'operador', 'consulta', 'unidad', 'autoridad'));

-- Quién ve el panel completo: sala y autoridades
create or replace function public.es_sala() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() in ('coordinador', 'operador', 'consulta', 'autoridad'), false)
$$;

-- Quién coordina (diario, comunicados y mensajes): sala que edita y autoridades
create or replace function public.puede_coordinar() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() in ('coordinador', 'operador', 'autoridad'), false)
$$;

do $$
declare t text;
begin
  foreach t in array array['diario', 'comunicados', 'mensajes'] loop
    execute format('drop policy if exists %1$s_alta on public.%1$s', t);
    execute format('create policy %1$s_alta on public.%1$s for insert to authenticated with check (public.puede_coordinar())', t);
    execute format('drop policy if exists %1$s_cambio on public.%1$s', t);
    execute format('create policy %1$s_cambio on public.%1$s for update to authenticated using (public.puede_coordinar()) with check (public.puede_coordinar())', t);
  end loop;
end $$;

-- Situación operativa y objetivos: coordinador o autoridad (el resto del dispositivo, solo el coordinador)
create or replace function public.decidir_situacion(p_dispositivo bigint, p_nivel smallint default null, p_objetivos text default null) returns public.dispositivos
language plpgsql security definer set search_path = public as $$
declare d public.dispositivos;
begin
  if coalesce(public.rol_actual() in ('coordinador', 'autoridad'), false) is false then
    raise exception 'Solo la dirección (coordinador o autoridad) puede cambiar la situación operativa.';
  end if;
  if p_nivel is not null and p_nivel not between 0 and 3 then raise exception 'Situación operativa no válida.'; end if;
  if p_objetivos is not null and char_length(p_objetivos) > 1000 then raise exception 'Los objetivos no pueden pasar de 1000 caracteres.'; end if;
  update public.dispositivos set nivel = coalesce(p_nivel, nivel), objetivos = coalesce(p_objetivos, objetivos)
  where id = p_dispositivo and activo returning * into d;
  if d.id is null then raise exception 'El dispositivo no existe o está cerrado.'; end if;
  return d;
end $$;
revoke all on function public.decidir_situacion(bigint, smallint, text) from public, anon;
grant execute on function public.decidir_situacion(bigint, smallint, text) to authenticated;

-- ---------- Informes de intervención ----------
create table if not exists public.informes (
  id bigint generated always as identity primary key,
  dispositivo_id bigint not null references public.dispositivos (id) on delete cascade,
  incidencia_id bigint not null references public.incidencias (id) on delete cascade,
  recurso_id bigint not null references public.recursos (id) on delete cascade,
  hora timestamptz not null default now(),
  resultado text not null check (resultado in ('Resuelto en el lugar', 'Traslado', 'Requiere más recursos', 'Sin intervención', 'Falsa alarma', 'Anulado', 'Otro')),
  atendidos smallint check (atendidos between 0 and 9999),
  texto text check (char_length(texto) <= 2000),
  actualizado timestamptz not null default now()
);
create index if not exists informes_incidencia on public.informes (incidencia_id);
alter table public.informes enable row level security;
drop policy if exists informes_ver on public.informes;
create policy informes_ver on public.informes for select to authenticated using (public.es_sala());
-- Sin políticas de alta ni de cambio: los informes solo entran por unidad_informe() y no se pueden editar
drop trigger if exists informes_bitacora on public.informes;
create trigger informes_bitacora after insert or update on public.informes for each row execute function public.registrar();

-- Asignación sobre la que informa la unidad: la activa o la última terminada en las 3 últimas horas
create or replace function public.mi_asignacion_para_informe() returns public.asignaciones
language sql stable security definer set search_path = public as $$
  select a.* from public.asignaciones a, public.mi_recurso() r
  where a.recurso_id = r.id and (a.activo or a.fin > now() - interval '3 hours')
  order by a.activo desc, a.fin desc nulls first limit 1
$$;

create or replace function public.unidad_informe(p_resultado text, p_atendidos smallint default null, p_texto text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.recursos;
  a public.asignaciones;
begin
  r := public.mi_recurso();
  if r.id is null then raise exception 'Esta cuenta no está vinculada a ningún recurso activo.'; end if;
  a := public.mi_asignacion_para_informe();
  if a.id is null then raise exception 'No hay ningún servicio reciente sobre el que informar.'; end if;
  insert into public.informes (dispositivo_id, incidencia_id, recurso_id, resultado, atendidos, texto)
  values (r.dispositivo_id, a.incidencia_id, r.id, p_resultado, p_atendidos, nullif(trim(p_texto), ''));
  return public.unidad_servicio();
end $$;
revoke all on function public.unidad_informe(text, smallint, text) from public, anon;
grant execute on function public.unidad_informe(text, smallint, text) to authenticated;
revoke all on function public.mi_asignacion_para_informe() from public, anon;

-- La app de la unidad también recibe el servicio pendiente de informe y lo ya informado
create or replace function public.unidad_servicio() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r public.recursos;
  a public.asignaciones;
  i public.incidencias;
  d public.dispositivos;
  pi public.asignaciones;
  ip public.incidencias;
begin
  r := public.mi_recurso();
  if r.id is null then return null; end if;
  select * into d from public.dispositivos where id = r.dispositivo_id;
  select * into a from public.asignaciones where recurso_id = r.id and activo limit 1;
  if a.id is not null then select * into i from public.incidencias where id = a.incidencia_id; end if;
  pi := public.mi_asignacion_para_informe();
  if pi.id is not null then select * into ip from public.incidencias where id = pi.incidencia_id; end if;
  return jsonb_build_object(
    'recurso', jsonb_build_object('id', r.id, 'indicativo', r.indicativo, 'servicio', r.servicio, 'tipo', r.tipo, 'estado', r.estado, 'estado_desde', r.estado_desde,
                                  'canal', r.canal, 'sector', r.sector, 'pos_hora', r.pos_hora, 'lat', r.lat, 'lng', r.lng),
    'dispositivo', jsonb_build_object('id', d.id, 'nombre', d.nombre, 'nivel', d.nivel, 'tipo', d.tipo),
    'asignacion', case when a.id is null then null else jsonb_build_object('id', a.id, 'activado', a.activado, 'recibido', a.recibido, 'en_camino', a.en_camino,
                                  'en_lugar', a.en_lugar, 'traslado', a.traslado, 'en_hospital', a.en_hospital) end,
    'incidencia', case when i.id is null then null else jsonb_build_object('id', i.id, 'tipo', i.tipo, 'subtipo', i.subtipo, 'prioridad', i.prioridad, 'lugar', i.lugar,
                                  'descripcion', i.descripcion, 'afectados', i.afectados, 'lat', i.lat, 'lng', i.lng, 'hora', i.hora, 'sector', i.sector) end,
    'companeros', coalesce((select jsonb_agg(jsonb_build_object('indicativo', r2.indicativo, 'servicio', r2.servicio, 'estado', r2.estado, 'lat', r2.lat, 'lng', r2.lng) order by r2.indicativo)
                            from public.asignaciones a2 join public.recursos r2 on r2.id = a2.recurso_id
                            where i.id is not null and a2.incidencia_id = i.id and a2.activo and a2.recurso_id <> r.id), '[]'::jsonb),
    'mensajes', coalesce((select jsonb_agg(m order by m.hora desc) from (
                            select id, hora, de, para, texto, prioridad from public.mensajes
                            where dispositivo_id = r.dispositivo_id and (para in (r.indicativo, 'Todas las unidades') or de = r.indicativo)
                            order by hora desc limit 30) m), '[]'::jsonb),
    'informe_sobre', case when ip.id is null then null else jsonb_build_object('incidencia_id', ip.id, 'tipo', ip.tipo, 'lugar', ip.lugar, 'activo', pi.activo,
                                  'enviados', coalesce((select jsonb_agg(jsonb_build_object('hora', f.hora, 'resultado', f.resultado) order by f.hora)
                                                        from public.informes f where f.incidencia_id = ip.id and f.recurso_id = r.id), '[]'::jsonb)) end
  );
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin execute 'alter publication supabase_realtime add table public.informes'; exception when duplicate_object then null; end;
  end if;
end $$;
