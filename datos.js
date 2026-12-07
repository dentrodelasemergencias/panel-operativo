// Capa de datos. La aplicación solo habla con estas funciones; por debajo hay dos motores:
//  · Supabase (uso real): usuarios, permisos y bitácora los garantiza el servidor.
//  · Demostración: datos ficticios en localStorage de este navegador. Los permisos se imitan en
//    el navegador solo para que la demostración se comporte igual; no son seguridad real.
import { config } from './config.js';

// Tablas de cada dispositivo y tablas generales (no dependen del dispositivo)
export const TABLAS = ['recursos', 'incidencias', 'asignaciones', 'asistencias', 'sitac', 'bitacora', 'organismos', 'comunicados', 'diario', 'puestos', 'canales', 'mensajes', 'informes'];
export const FLOTA = ['vehiculos', 'repostajes', 'directorio'];
const ORDEN = {
  recursos: ['indicativo', true], incidencias: ['hora', false], asignaciones: ['activado', false], asistencias: ['hora', false], sitac: ['id', true], bitacora: ['hora', false],
  organismos: ['hora', true], comunicados: ['hora', false], diario: ['hora', false], puestos: ['id', true], canales: ['nombre', true], mensajes: ['hora', false], informes: ['hora', false],
  vehiculos: ['indicativo', true], repostajes: ['fecha', false], directorio: ['organismo', true],
};
// Estados de recurso y efecto sobre la asignación activa (igual que en la base de datos)
export const FASES = { 'En camino': 'en_camino', 'En lugar': 'en_lugar', Traslado: 'traslado', 'En hospital': 'en_hospital' };
export const LIBRES = ['Disponible', 'Regreso', 'Fuera de servicio'];
export const SERVICIOS = ['Sanitario', 'Bomberos', 'Policía', 'Protección Civil', 'Servicios municipales', 'Mando', 'Logística', 'Otros'];
export const servicioPorTipo = (t) => (['SVB', 'SVA', 'SVAE', 'Equipo a pie', 'Moto', 'Puesto sanitario'].includes(t) ? 'Sanitario' : t === 'Bomberos' ? 'Bomberos' : t === 'Policía' ? 'Policía' : t === 'Protección Civil' ? 'Protección Civil' : ['Mando', 'PMA'].includes(t) ? 'Mando' : t === 'Logística' ? 'Logística' : 'Otros');
export const RESULTADOS_INFORME = ['Resuelto en el lugar', 'Traslado', 'Requiere más recursos', 'Sin intervención', 'Falsa alarma', 'Anulado', 'Otro'];
export const ESTADOS_UNIDAD = ['En camino', 'En lugar', 'Traslado', 'En hospital', 'Regreso', 'Disponible', 'Fuera de servicio'];

const traducir = (msg = '') => {
  if (/Invalid login credentials/i.test(msg)) return 'Usuario o contraseña incorrectos.';
  if (/Email not confirmed/i.test(msg)) return 'La cuenta aún no está confirmada.';
  if (/row-level security|permission denied|violates row-level/i.test(msg)) return 'Tu rol no permite esta acción.';
  if (/asignaciones_una_activa|ya está asignado/i.test(msg)) return 'Ese recurso ya está asignado a otra incidencia. Libéralo antes de reasignarlo.';
  if (/recursos_usuario_activo/i.test(msg)) return 'Esa cuenta ya está vinculada a otro recurso de este dispositivo.';
  if (/duplicate key|unique/i.test(msg)) return 'Ya existe un registro con ese identificador en este dispositivo.';
  if (/^(No puedes|Solo el coordinador|Solo la dirección|Esta cuenta|Estado no permitido|Posición no válida|El mensaje|Prioridad no válida|Situación operativa no válida|Los objetivos|El dispositivo no existe|No hay ningún servicio)/.test(msg)) return msg;
  if (/informes_resultado_check/i.test(msg)) return 'Resultado del informe no válido.';
  if (/check constraint/i.test(msg)) return 'Algún dato no tiene el formato permitido.';
  if (/Failed to fetch|NetworkError/i.test(msg)) return 'Sin conexión con el servidor. Revisa la red e inténtalo de nuevo.';
  return msg || 'Error desconocido.';
};

// ---------------------------------------------------------------- Supabase
async function motorSupabase() {
  // Librería guardada en el propio panel (vendor/), sin depender de CDN de terceros
  if (!window.supabase) await new Promise((ok, ko) => { const s = document.createElement('script'); s.src = new URL('./vendor/supabase.js', import.meta.url).href; s.onload = ok; s.onerror = () => ko(new Error('No se pudo cargar la librería de Supabase')); document.head.append(s); });
  const { createClient } = window.supabase;
  const sb = createClient(config.supabaseUrl, config.supabaseAnonKey, { auth: { persistSession: true } });
  const cargarPerfil = async () => {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return null;
    const { data, error } = await sb.from('perfiles').select('nombre, rol, activo').eq('id', user.id).maybeSingle();
    if (error) throw new Error(traducir(error.message));
    if (!data || !data.activo) { await sb.auth.signOut(); throw new Error('Tu usuario no tiene acceso activo. Pide al coordinador que te dé de alta.'); }
    return { id: user.id, email: user.email, nombre: data.nombre, rol: data.rol };
  };
  const r = async (p) => { const { data, error } = await p; if (error) throw new Error(traducir(error.message)); return data; };
  return {
    demo: false,
    async sesion() { return cargarPerfil(); },
    async entrar(email, clave) {
      const { error } = await sb.auth.signInWithPassword({ email, password: clave });
      if (error) throw new Error(traducir(error.message));
      return cargarPerfil();
    },
    async salir() { await sb.auth.signOut(); },
    // Enlaces del correo (invitación o recuperación): la librería abre la sesión a partir del enlace
    async haySesion() { const { data } = await sb.auth.getSession(); return !!data.session; },
    async cambiarClave(clave) {
      const { error } = await sb.auth.updateUser({ password: clave });
      if (error) throw new Error(traducir(error.message));
      return cargarPerfil();
    },
    async recuperar(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      if (error) throw new Error(traducir(error.message));
    },
    dispositivos: () => r(sb.from('dispositivos').select('*').order('inicio', { ascending: false })),
    crearDispositivo: (fila) => r(sb.from('dispositivos').insert(fila).select().single()),
    cambiarDispositivo: (id, cambios) => r(sb.from('dispositivos').update(cambios).eq('id', id).select().single()),
    // Lectura por páginas de 1000 (límite del servidor): un dispositivo largo no pierde registros
    async listar(tabla, disp) {
      const [col, asc] = ORDEN[tabla];
      const max = tabla === 'bitacora' ? 500 : 20000;
      let todo = [];
      for (let desde = 0; desde < max; desde += 1000) {
        const parte = await r(sb.from(tabla).select('*').eq('dispositivo_id', disp).order(col, { ascending: asc }).order('id', { ascending: asc }).range(desde, Math.min(desde + 999, max - 1)));
        todo = todo.concat(parte);
        if (parte.length < 1000) break;
      }
      return todo;
    },
    crear: (tabla, fila) => r(sb.from(tabla).insert(fila).select().single()),
    cambiar: (tabla, id, cambios) => r(sb.from(tabla).update(cambios).eq('id', id).select().single()),
    flota: (tabla) => { const [col, asc] = ORDEN[tabla]; return r(sb.from(tabla).select('*').order(col, { ascending: asc }).limit(500)); },
    perfiles: () => r(sb.from('perfiles').select('id, nombre, rol, activo, creado').order('nombre')),
    cambiarPerfil: (id, cambios) => r(sb.from('perfiles').update(cambios).eq('id', id).select().single()),
    rpc: (nombre, args) => r(sb.rpc(nombre, args)),
    yo: async () => (await sb.auth.getUser()).data.user?.id,
    alCambiar(disp, aviso) {
      const canal = sb.channel(`disp-${disp}`);
      for (const t of TABLAS) canal.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `dispositivo_id=eq.${disp}` }, (p) => aviso(t, null, p));
      for (const t of FLOTA) canal.on('postgres_changes', { event: '*', schema: 'public', table: t }, (p) => aviso(t, null, p));
      canal.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'dispositivos', filter: `id=eq.${disp}` }, () => aviso('dispositivos'));
      canal.subscribe((estado) => aviso(null, estado));
      return () => sb.removeChannel(canal);
    },
  };
}

// ---------------------------------------------------------------- Demostración
const CLAVE = 'panel-operativo-demo-v6';
const USUARIOS_DEMO = [
  { id: 'u-coord', email: 'coordinacion@demo.es', clave: 'demo1234', nombre: 'Jefatura de sala (demo)', rol: 'coordinador' },
  { id: 'u-oper', email: 'operador@demo.es', clave: 'demo1234', nombre: 'Operador 1 (demo)', rol: 'operador' },
  { id: 'u-cons', email: 'consulta@demo.es', clave: 'demo1234', nombre: 'Consulta (demo)', rol: 'consulta' },
  { id: 'u-unidad', email: 'unidad@demo.es', clave: 'demo1234', nombre: 'SVB-2 (demo)', rol: 'unidad' },
  { id: 'u-unidad2', email: 'policia@demo.es', clave: 'demo1234', nombre: 'POL-2 (demo)', rol: 'unidad' },
  { id: 'u-autoridad', email: 'autoridad@demo.es', clave: 'demo1234', nombre: 'Alcaldía (demo)', rol: 'autoridad' },
];
const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
const dentroDe = (dias) => new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);

function semilla() {
  // Simulacro ficticio en el casco histórico de Ferrol (A Coruña). Ningún dato es real.
  const d = { seq: 1000, perfiles: USUARIOS_DEMO.map(({ id, nombre, rol }) => ({ id, nombre, rol, activo: true, creado: hace(60 * 24 * 30) })) };
  for (const t of [...TABLAS, ...FLOTA, 'dispositivos', 'posiciones']) d[t] = [];
  d.perfiles.push({ id: 'u-nuevo', nombre: 'nueva.cuenta', rol: 'consulta', activo: false, creado: hace(30) });
  d.dispositivos.push({ id: 1, nombre: 'Simulacro · Derrumbe de grada en procesión nocturna', lugar: 'Ferrol, casco histórico', tipo: 'Simulacro', nivel: 1,
    plan: 'Plan de autoprotección del evento (ficticio)', director: 'Jefatura de guardia (demo)', objetivos: 'Atender a las víctimas, asegurar la zona y reabrir el recorrido.', inicio: hace(180), fin: null, activo: true });
  const veh = [
    ['AMB-01', '4321KLM', 'SVA', 'En servicio', 148230, dentroDe(70), dentroDe(200)],
    ['AMB-02', '8765JHG', 'SVB', 'En servicio', 201550, dentroDe(13), dentroDe(110)],
    ['AMB-03', '1122LMN', 'SVB', 'En servicio', 96410, dentroDe(270), dentroDe(270)],
    ['AMB-04', '3344KJH', 'SVB', 'En taller', 233900, dentroDe(-9), dentroDe(25)],
    ['LOG-01', '5566HGF', 'Logística', 'Operativo', 61200, dentroDe(150), dentroDe(150)],
  ];
  veh.forEach(([indicativo, matricula, tipo, estado, km, itv, seguro], i) => d.vehiculos.push({ id: 200 + i, indicativo, matricula, tipo, estado, km, itv, seguro, notas: '', actualizado: hace(60) }));
  d.repostajes.push({ id: 300, vehiculo_id: 200, fecha: hace(26 * 60), litros: 52.4, importe: 84.36, km: 148100 }, { id: 301, vehiculo_id: 201, fecha: hace(50 * 60), litros: 47.9, importe: 77.12, km: 201300 });
  // [indicativo, servicio, tipo, estado, min en estado, ubicación, dotación, canal, sector, lat, lng, vehículo, fuente, min desde posición, usuario]
  const rec = [
    ['SVA-1', 'Sanitario', 'SVA', 'En lugar', 9, 'Plaza de Armas', '1 médico, 1 enfermero, 1 TES', 'Sanitario', 'Sector A', 43.48372, -8.23540, 200, 'Móvil', 0.3, null],
    ['SVB-1', 'Sanitario', 'SVB', 'Traslado', 4, 'Hacia hospital', '2 TES', 'Sanitario', null, 43.4880, -8.2262, 201, 'Móvil', 0.2, null],
    ['SVB-2', 'Sanitario', 'SVB', 'Disponible', 35, 'Calle Real (base)', '2 TES', 'Sanitario', null, 43.48215, -8.23845, 202, 'Móvil', 0.5, 'u-unidad'],
    ['PC-1', 'Protección Civil', 'Equipo de apoyo a pie', 'Activado', 2, 'Tramo 3, calle Real', '3 voluntarios', 'Logística', 'Sector B', 43.48140, -8.23995, null, 'Manual', 20, null],
    ['PC-2', 'Protección Civil', 'Vehículo de intervención', 'Disponible', 50, 'Tramo 5, Dolores', '2 voluntarios', 'Logística', 'Sector B', 43.48050, -8.24205, null, 'Manual', 50, null],
    ['BUL-1', 'Bomberos', 'Bomba urbana ligera', 'En camino', 3, 'Desde el parque', '1 jefe de dotación, 4 bomberos', 'Mando', null, 43.4868, -8.2300, null, 'Móvil', 0.4, null],
    ['POL-1', 'Policía', 'Patrulla Policía Local', 'En lugar', 14, 'Cruce Real / Iglesia', '2 agentes', 'Mando', 'Sector A', 43.48095, -8.24120, null, 'Manual', 14, null],
    ['PMA', 'Mando', 'Puesto de mando avanzado', 'En lugar', 120, 'Plaza de Armas', 'Director del PMA y 2 técnicos', 'Mando', null, 43.48335, -8.23460, null, 'Manual', 120, null],
    ['LOG-1', 'Logística', 'Furgón logístico', 'Fuera de servicio', 60, 'Base logística', '1 técnico', 'Logística', null, 43.48460, -8.23310, 204, 'Manual', 60, null],
    ['BRP-1', 'Bomberos', 'Bomba rural pesada', 'Disponible', 180, 'Parque de bomberos', '1 jefe de dotación, 3 bomberos', 'Mando', null, 43.4905, -8.2265, null, 'Manual', 180, null],
    ['POL-2', 'Policía', 'Patrulla Policía Local', 'Disponible', 25, 'Cantón de Molíns', '2 agentes', 'Mando', null, 43.48300, -8.23700, null, 'Móvil', 0.6, 'u-unidad2'],
    ['GC-1', 'Policía', 'Patrulla Guardia Civil', 'Disponible', 90, 'Acceso norte', '2 agentes', 'Mando', null, 43.4920, -8.2390, null, 'Manual', 90, null],
    ['MUN-1', 'Servicios municipales', 'Brigada de obras', 'Disponible', 120, 'Almacén municipal', '3 operarios', 'Logística', null, 43.4855, -8.2280, null, 'Manual', 120, null],
    ['JEF-1', 'Mando', 'Jefe de intervención', 'En lugar', 9, 'Plaza de Armas', 'Oficial de bomberos', 'Mando', 'Sector A', 43.48360, -8.23490, null, 'Móvil', 0.8, null],
  ];
  rec.forEach(([indicativo, servicio, tipo, estado, mEst, ubicacion, dotacion, canal, sector, lat, lng, vehiculo_id, pos_fuente, mPos, usuario_id], i) => d.recursos.push({
    id: i + 1, dispositivo_id: 1, indicativo, servicio, tipo, estado, estado_desde: hace(mEst), ubicacion, dotacion, canal, sector, lat, lng, vehiculo_id, pos_fuente, pos_hora: hace(mPos), pos_precision: pos_fuente === 'Móvil' ? 8 : null, usuario_id, actualizado: hace(mEst) }));
  // [min, lugar, tipo, subtipo, prio, descripción, estado, lat, lng, origen, comunicante, afectados, sector]
  const inc = [
    [95, 'Calle Real, 20', 'Sanitaria', 'Golpe de calor', 2, 'Mareo por calor en zona de público.', 'Cerrada', 43.48190, -8.23890, 'Radio', 'PC-1', 1, null],
    [52, 'Tramo 3', 'Extravío', 'Menor extraviado', 2, 'Menor separado de su familia; localizado y entregado.', 'Cerrada', 43.48120, -8.24020, 'Presencial', 'Voluntariado', 1, 'Sector B'],
    [11, 'Plaza de Armas, grada norte', 'Rescate', 'Derrumbe de estructura', 1, 'Cede una grada desmontable. Varias personas en el suelo, alguna atrapada.', 'En curso', 43.48380, -8.23550, 'Llamada', 'Organización del evento', 6, 'Sector A'],
    [8, 'Cruce Real / Iglesia', 'Seguridad', 'Aglomeración', 2, 'Avalancha de público hacia la plaza. Se pide cortar el paso.', 'En curso', 43.48095, -8.24120, 'Radio', 'POL-1', null, 'Sector A'],
    [3, 'Tramo 3', 'Logística', 'Suministro', 3, 'Vallas caídas en el recorrido; hay que retirarlas.', 'En curso', 43.48150, -8.23975, 'Radio', 'PC-1', null, 'Sector B'],
    [2, 'Calle Concepción Arenal, 12', 'Incendio', 'Conato', 2, 'Humo en bajo comercial cercano a la zona.', 'Abierta', 43.48420, -8.23380, 'Llamada', 'Particular (teléfono en registro de llamadas)', null, null],
  ];
  inc.forEach(([min, lugar, tipo, subtipo, prioridad, descripcion, estado, lat, lng, origen, comunicante, afectados, sector], i) => d.incidencias.push({
    id: i + 1, dispositivo_id: 1, hora: hace(min), llamada: origen === 'Llamada' ? hace(min + 1.5) : null, telefono: null, lugar, tipo, subtipo, prioridad, descripcion, estado, lat, lng, origen, comunicante, afectados, sector, cerrada: estado === 'Cerrada' ? hace(min - 20) : null, actualizado: hace(min) }));
  // Asignaciones con sus tiempos
  const asg = (id, inc, rec, act, cam, lug, tras, hosp, fin) => d.asignaciones.push({ id, dispositivo_id: 1, incidencia_id: inc, recurso_id: rec, activado: hace(act), en_camino: cam != null ? hace(cam) : null, en_lugar: lug != null ? hace(lug) : null, traslado: tras != null ? hace(tras) : null, en_hospital: hosp != null ? hace(hosp) : null, fin: fin != null ? hace(fin) : null, activo: fin == null, actualizado: hace(1) });
  asg(500, 1, 4, 94, 93, 89, null, null, 76);
  asg(501, 2, 5, 51, 50, 46, null, null, 30);
  asg(502, 3, 1, 10, 10, 9, null, null, null);
  asg(503, 3, 2, 10, 9.5, 7, 4, null, null);
  asg(504, 3, 6, 9, 3, null, null, null, null);
  asg(505, 4, 7, 7.5, 7, 6, null, null, null);
  asg(506, 5, 4, 2, null, null, null, null, null);
  const asi = [
    ['A-0101', 'Verde', 95, 'Alta in situ', '', 1, null, null, null],
    ['T-0001', 'Rojo', 9, 'Traslado', 'Hospital de referencia', 3, 2, 4, 'Sector A'],
    ['T-0002', 'Amarillo', 8, 'Pendiente', '', 3, null, null, 'Sector A'],
    ['T-0003', 'Amarillo', 7, 'Pendiente', '', 3, null, null, 'Sector A'],
    ['T-0004', 'Verde', 6, 'Pendiente', '', 3, null, null, 'Sector A'],
    ['T-0005', 'Verde', 6, 'Alta in situ', '', 3, null, null, 'Sector A'],
    ['A-0103', 'Verde', 2, 'Pendiente', '', 5, null, null, 'Sector B'],
  ];
  asi.forEach(([tarjeta, color, min, destino, hospital, incidencia_id, recurso_id, salida, sector], i) => d.asistencias.push({ id: i + 1, dispositivo_id: 1, tarjeta, color, hora: hace(min), destino, hospital, incidencia_id, recurso_id, salida: salida != null ? hace(salida) : null, sector, actualizado: hace(min) }));
  const ruta = [[-8.24260, 43.47990], [-8.24120, 43.48095], [-8.23995, 43.48140], [-8.23845, 43.48215], [-8.23700, 43.48290], [-8.23550, 43.48380]];
  const sit = (clase, simbolo, nombre, geometria) => d.sitac.push({ id: ++d.seq, dispositivo_id: 1, clase, simbolo, nombre, geometria, visible: true });
  sit('Línea', 'Itinerario de evacuación', 'Recorrido de la procesión', { type: 'LineString', coordinates: ruta });
  sit('Zona', 'Perímetro', 'Perímetro del dispositivo', { type: 'Polygon', coordinates: [[[-8.2440, 43.4790], [-8.2325, 43.4790], [-8.2325, 43.4852], [-8.2440, 43.4852], [-8.2440, 43.4790]]] });
  sit('Zona', 'Zona caliente', 'Grada derrumbada', { type: 'Polygon', coordinates: [[[-8.23585, 43.48362], [-8.23515, 43.48362], [-8.23515, 43.48398], [-8.23585, 43.48398], [-8.23585, 43.48362]]] });
  sit('Zona', 'Sector', 'Sector A', { type: 'Polygon', coordinates: [[[-8.2420, 43.4806], [-8.2330, 43.4806], [-8.2330, 43.4850], [-8.2420, 43.4850], [-8.2420, 43.4806]]] });
  sit('Zona', 'Sector', 'Sector B', { type: 'Polygon', coordinates: [[[-8.2440, 43.4792], [-8.2380, 43.4792], [-8.2380, 43.4806], [-8.2440, 43.4806], [-8.2440, 43.4792]]] });
  sit('PMA', 'PMA', 'PMA Plaza de Armas', { type: 'Point', coordinates: [-8.23460, 43.48335] });
  sit('Punto', 'Área de triaje', 'Triaje', { type: 'Point', coordinates: [-8.23500, 43.48345] });
  sit('Punto', 'Nido de ambulancias', 'Nido de ambulancias', { type: 'Point', coordinates: [-8.23330, 43.48390] });
  sit('Punto', 'Acceso', 'Acceso ambulancias', { type: 'Point', coordinates: [-8.23310, 43.48420] });
  sit('Punto', 'Punto de encuentro', 'Punto de encuentro de extraviados', { type: 'Point', coordinates: [-8.23750, 43.48330] });
  sit('Punto', 'Corte de vía', 'Corte de tráfico', { type: 'Point', coordinates: [-8.24300, 43.48120] });
  const org = [['Servicio de urgencias sanitarias', 'Sanitario', 'En zona', 'Médico coordinador', 'Teléfono de coordinación', 'Sanitario', true, true, 12],
    ['Bomberos municipales', 'Bomberos', 'Movilizado', 'Jefe de guardia', 'Indicativo B-JEFE', 'Mando', true, false, 9],
    ['Policía Local', 'Policía', 'En zona', 'Oficial de servicio', 'Indicativo P-10', 'Mando', true, true, 30],
    ['Protección Civil', 'Protección Civil', 'En zona', 'Jefe de agrupación', 'Indicativo PC-1', 'Logística', false, true, 120],
    ['Servicios municipales', 'Servicios básicos', 'Alertado', 'Guardia de obras', 'Teléfono de guardia', null, false, false, 5]];
  org.forEach(([nombre, tipo, estado, enlace, contacto, canal, en_cecop, en_pma, min]) => d.organismos.push({ id: ++d.seq, dispositivo_id: 1, nombre, tipo, estado, enlace, contacto, canal, en_cecop, en_pma, hora: hace(min), actualizado: hace(min) }));
  d.comunicados.push(
    { id: ++d.seq, dispositivo_id: 1, hora: hace(7), tipo: 'Organismos', destinatarios: 'Todos los organismos', asunto: 'Activación del nivel 1', texto: 'Se activa el nivel 1 del plan por el derrumbe de una grada en la Plaza de Armas. PMA en la propia plaza. Canal de mando: Mando.', estado: 'Emitido', emitido: hace(6), actualizado: hace(6) },
    { id: ++d.seq, dispositivo_id: 1, hora: hace(2), tipo: 'Población', destinatarios: 'Redes sociales y megafonía', asunto: 'Recomendaciones al público', texto: 'Se ruega no acceder a la Plaza de Armas y seguir las indicaciones del personal. El recorrido de la procesión queda suspendido.', estado: 'Borrador', emitido: null, actualizado: hace(2) });
  const dia = [[11, 'Situación', 'Derrumbe de grada en Plaza de Armas. Varias víctimas.', 'PMA', 'CECOP'], [9, 'Decisión', 'Se activa el nivel 1 del plan.', 'Director del plan', null],
    [8, 'Orden', 'Policía Local corta el acceso desde la calle Real.', 'CECOP', 'POL-1'], [6, 'Solicitud', 'Se solicita una segunda SVA.', 'PMA', 'CECOP'], [3, 'Información', 'Primer traslado: 1 rojo hacia hospital de referencia.', 'SVB-1', 'PMA']];
  dia.forEach(([min, clase, texto, origen, destino]) => d.diario.push({ id: ++d.seq, dispositivo_id: 1, hora: hace(min), clase, texto, origen, destino, actualizado: hace(min) }));
  const pue = [['CECOP', 'Director del plan', 'Jefatura de guardia (demo)', 'Ayuntamiento', 'Teléfono CECOP', 'Mando', null], ['CECOP', 'Jefe de sala', 'Operador 1 (demo)', 'Ayuntamiento', null, 'Mando', null],
    ['PMA', 'Director del PMA', 'Oficial de servicio', 'Policía Local', 'P-10', 'Mando', null], ['PMA', 'Jefe sanitario', 'SVA-1', 'Servicio sanitario', 'SVA-1', 'Sanitario', null],
    ['PMA', 'Jefe de seguridad', 'POL-1', 'Policía Local', 'POL-1', 'Mando', null], ['PMA', 'Jefe de logística', 'PC-1', 'Protección Civil', 'PC-1', 'Logística', null],
    ['Sector', 'Jefe de sector', 'SVA-1', 'Servicio sanitario', 'SVA-1', 'Sanitario', 'Sector A'], ['Sector', 'Jefe de sector', 'PC-2', 'Protección Civil', 'PC-2', 'Logística', 'Sector B']];
  pue.forEach(([ambito, funcion, titular, organismo, contacto, canal, sector]) => d.puestos.push({ id: ++d.seq, dispositivo_id: 1, ambito, funcion, titular, organismo, contacto, canal, sector, actualizado: hace(60) }));
  const can = [['Mando', 'TETRA', 'TG mando (demo)', 'CECOP, PMA y jefes de organismo', 'Todos'], ['Sanitario', 'DMR', 'TG 2', 'Recursos sanitarios y PMA', 'Servicio sanitario'],
    ['Logística', 'DMR', 'TG 3', 'Logística y voluntariado', 'Protección Civil'], ['Teléfono CECOP', 'Telefonía', 'Número de la sala (demo)', 'Respaldo si cae la radio', 'Ayuntamiento']];
  can.forEach(([nombre, sistema, identificador, uso, organismo]) => d.canales.push({ id: ++d.seq, dispositivo_id: 1, nombre, sistema, identificador, uso, organismo, actualizado: hace(120) }));
  const men = [[10, 'PMA', 'CECOP', 'Mando', 'Emergencia', 'Derrumbe de grada en Plaza de Armas, al menos 6 afectados.', 3], [6, 'PMA', 'CECOP', 'Mando', 'Urgente', 'Solicito segunda SVA al PMA.', 3],
    [4, 'SVB-1', 'PMA', 'Sanitario', 'Rutina', 'Salgo con tarjeta T-0001 hacia hospital de referencia.', 3], [2, 'Sala', 'BRP-1', 'Mando', 'Urgente', 'Prepárese para salir a Concepción Arenal 12: humo en bajo comercial.', 6], [1, 'Sala', 'SVB-2', 'Sanitario', 'Rutina', 'Quede en la base de la calle Real.', null]];
  men.forEach(([min, de, para, canal, prioridad, texto, incidencia_id]) => d.mensajes.push({ id: ++d.seq, dispositivo_id: 1, hora: hace(min), de, para, canal, prioridad, texto, incidencia_id, actualizado: hace(min) }));
  const dir = [['Jefatura de guardia', 'Jefe de guardia', 'Bomberos municipales', 'Teléfono de guardia (demo)', 'B-JEFE', ''], ['Sala de coordinación sanitaria', 'Médico coordinador', 'Servicio de urgencias sanitarias', 'Teléfono de coordinación (demo)', '', ''],
    ['Oficial de servicio', 'Oficial', 'Policía Local', 'Teléfono de la jefatura (demo)', 'P-10', ''], ['Jefe de agrupación', 'Jefe', 'Protección Civil', 'Teléfono de la agrupación (demo)', 'PC-1', '']];
  dir.forEach(([nombre, cargo, organismo, telefono, indicativo, correo]) => d.directorio.push({ id: ++d.seq, nombre, cargo, organismo, telefono, indicativo, correo, notas: '', actualizado: hace(500) }));
  d.informes.push(
    { id: ++d.seq, dispositivo_id: 1, incidencia_id: 1, recurso_id: 4, hora: hace(77), resultado: 'Resuelto en el lugar', atendidos: 1, texto: 'Mareo por calor. Se hidrata y se recupera; no precisa traslado.', actualizado: hace(77) },
    { id: ++d.seq, dispositivo_id: 1, incidencia_id: 2, recurso_id: 5, hora: hace(31), resultado: 'Resuelto en el lugar', atendidos: 1, texto: 'Menor entregado a su familia en el punto de encuentro.', actualizado: hace(31) });
  d.bitacora.push({ id: 1, dispositivo_id: 1, tabla: 'dispositivos', registro_id: 1, accion: 'Alta', detalle: { nombre: d.dispositivos[0].nombre }, usuario_nombre: 'Jefatura de sala (demo)', hora: hace(180) });
  return d;
}

// Valores por defecto: los mismos que pone la base de datos real
const DEFECTOS = {
  recursos: { estado: 'Disponible' }, incidencias: { estado: 'Abierta', prioridad: 2, origen: 'Llamada' }, asistencias: { destino: 'Pendiente' },
  organismos: { tipo: 'Otro', estado: 'Alertado', en_cecop: false, en_pma: false }, comunicados: { tipo: 'Organismos', estado: 'Borrador' },
  diario: { clase: 'Información' }, puestos: { ambito: 'PMA' }, canales: { sistema: 'DMR' }, mensajes: { prioridad: 'Rutina' }, vehiculos: { estado: 'Operativo' }, sitac: { visible: true },
};
const IGNORAR_BITACORA = ['actualizado', 'lat', 'lng', 'pos_hora', 'pos_precision', 'pos_fuente', 'estado_desde', 'emitido', 'cerrada'];

function motorDemo() {
  let d;
  try { d = JSON.parse(localStorage.getItem(CLAVE)) || semilla(); } catch { d = semilla(); }
  let usuario = null;
  try { usuario = JSON.parse(sessionStorage.getItem(CLAVE + '-sesion')); } catch { usuario = null; }
  const oyentes = new Set();
  const ahora = () => new Date().toISOString();
  const guardar = (tabla) => {
    try { localStorage.setItem(CLAVE, JSON.stringify(d)); } catch { /* almacenamiento lleno o bloqueado: la demo sigue en memoria */ }
    oyentes.forEach((f) => f(tabla));
  };
  const exige = (roles) => { if (!usuario || !roles.includes(usuario.rol)) throw new Error('Tu rol no permite esta acción.'); };
  const EDITAN = ['coordinador', 'operador'];
  const COORDINAN = ['coordinador', 'operador', 'autoridad'];
  const quienes = (tabla) => (tabla === 'vehiculos' ? ['coordinador'] : ['diario', 'comunicados', 'mensajes'].includes(tabla) ? COORDINAN : tabla === 'informes' ? [] : EDITAN);
  const anotar = (tabla, fila, accion, detalle) => {
    const det = accion === 'Cambio' ? Object.fromEntries(Object.entries(detalle).filter(([k]) => !IGNORAR_BITACORA.includes(k))) : detalle;
    if (accion === 'Cambio' && !Object.keys(det).length) return;
    d.bitacora.unshift({ id: ++d.seq, dispositivo_id: tabla === 'dispositivos' ? fila.id : fila.dispositivo_id, tabla, registro_id: fila.id, accion, detalle: det, usuario_nombre: usuario?.nombre, hora: ahora() });
  };
  const validar = (tabla, fila) => {
    if (tabla === 'asistencias') {
      if (!/^[A-Za-z0-9-]{1,20}$/.test(fila.tarjeta || '')) throw new Error('El número de tarjeta solo admite letras, números y guiones (sin espacios ni nombres).');
      if (d.asistencias.some((a) => a.dispositivo_id === fila.dispositivo_id && a.tarjeta === fila.tarjeta && a.id !== fila.id)) throw new Error('Ya existe un registro con ese identificador en este dispositivo.');
    }
    if (tabla === 'repostajes' && !(fila.litros > 0 && fila.litros < 500)) throw new Error('Los litros deben estar entre 0 y 500.');
    if (tabla === 'vehiculos' && d.vehiculos.some((v) => v.indicativo === fila.indicativo && v.id !== fila.id)) throw new Error('Ya existe un vehículo con ese indicativo.');
    if (tabla === 'recursos' && d.recursos.some((r) => r.dispositivo_id === fila.dispositivo_id && r.indicativo === fila.indicativo && r.id !== fila.id)) throw new Error('Ya existe un registro con ese identificador en este dispositivo.');
    if (tabla === 'recursos' && fila.usuario_id && d.recursos.some((r) => r.dispositivo_id === fila.dispositivo_id && r.usuario_id === fila.usuario_id && r.id !== fila.id)) throw new Error('Esa cuenta ya está vinculada a otro recurso de este dispositivo.');
    if (tabla === 'asignaciones' && d.asignaciones.some((a) => a.recurso_id === fila.recurso_id && a.activo && a.id !== fila.id)) throw new Error('Ese recurso ya está asignado a otra incidencia. Libéralo antes de reasignarlo.');
  };
  // Mismos efectos que los disparadores de la base de datos
  const cambiarRecurso = (r, cambios) => {
    if (cambios.usuario_id !== undefined && cambios.usuario_id !== r.usuario_id && usuario?.rol !== 'coordinador') throw new Error('Solo el coordinador puede vincular la cuenta de una unidad.');
    const antes = r.estado;
    if (('lat' in cambios || 'lng' in cambios) && !('pos_fuente' in cambios)) Object.assign(cambios, { pos_fuente: 'Manual', pos_hora: ahora(), pos_precision: null });
    Object.assign(r, cambios, { actualizado: ahora() });
    if (cambios.estado && cambios.estado !== antes) {
      r.estado_desde = ahora();
      const a = d.asignaciones.find((x) => x.recurso_id === r.id && x.activo);
      if (a) {
        const campo = FASES[r.estado]; if (campo && !a[campo]) a[campo] = ahora();
        if (LIBRES.includes(r.estado)) { a.fin = ahora(); a.activo = false; }
        a.actualizado = ahora();
      }
    }
  };
  const miRecurso = () => d.recursos.filter((r) => r.usuario_id === usuario?.id && d.dispositivos.find((x) => x.id === r.dispositivo_id)?.activo)
    .sort((a, b) => d.dispositivos.find((x) => x.id === b.dispositivo_id).inicio.localeCompare(d.dispositivos.find((x) => x.id === a.dispositivo_id).inicio))[0];
  const servicio = () => {
    const r = miRecurso(); if (!r) return null;
    const a = d.asignaciones.find((x) => x.recurso_id === r.id && x.activo);
    const i = a && d.incidencias.find((x) => x.id === a.incidencia_id);
    const disp = d.dispositivos.find((x) => x.id === r.dispositivo_id);
    const companeros = i ? d.asignaciones.filter((x) => x.incidencia_id === i.id && x.activo && x.recurso_id !== r.id).map((x) => d.recursos.find((y) => y.id === x.recurso_id))
      .map((y) => ({ indicativo: y.indicativo, servicio: y.servicio, estado: y.estado, lat: y.lat, lng: y.lng })).sort((p, q) => p.indicativo.localeCompare(q.indicativo)) : [];
    const mensajes = d.mensajes.filter((m) => m.dispositivo_id === r.dispositivo_id && ([r.indicativo, 'Todas las unidades'].includes(m.para) || m.de === r.indicativo))
      .sort((p, q) => q.hora.localeCompare(p.hora)).slice(0, 30).map(({ id, hora, de, para, texto, prioridad }) => ({ id, hora, de, para, texto, prioridad }));
    return { recurso: { id: r.id, indicativo: r.indicativo, servicio: r.servicio, tipo: r.tipo, estado: r.estado, estado_desde: r.estado_desde, canal: r.canal, sector: r.sector, pos_hora: r.pos_hora, lat: r.lat, lng: r.lng },
      dispositivo: { id: disp.id, nombre: disp.nombre, nivel: disp.nivel, tipo: disp.tipo },
      asignacion: a ? { id: a.id, activado: a.activado, recibido: a.recibido || null, en_camino: a.en_camino, en_lugar: a.en_lugar, traslado: a.traslado, en_hospital: a.en_hospital } : null,
      incidencia: i ? { id: i.id, tipo: i.tipo, subtipo: i.subtipo, prioridad: i.prioridad, lugar: i.lugar, descripcion: i.descripcion, afectados: i.afectados, lat: i.lat, lng: i.lng, hora: i.hora, sector: i.sector } : null,
      companeros, mensajes, informe_sobre: informeSobre(r) };
  };
  const asignacionParaInforme = (r) => d.asignaciones.filter((x) => x.recurso_id === r.id && (x.activo || (x.fin && Date.now() - new Date(x.fin) < 3 * 3600000)))
    .sort((x, y) => (y.activo - x.activo) || (y.fin || '').localeCompare(x.fin || ''))[0];
  const informeSobre = (r) => {
    const a = asignacionParaInforme(r); if (!a) return null;
    const i = d.incidencias.find((x) => x.id === a.incidencia_id);
    return { incidencia_id: i.id, tipo: i.tipo, lugar: i.lugar, activo: a.activo, enviados: d.informes.filter((f) => f.incidencia_id === i.id && f.recurso_id === r.id).sort((x, y) => x.hora.localeCompare(y.hora)).map((f) => ({ hora: f.hora, resultado: f.resultado })) };
  };
  const ordenar = (lista, tabla) => { const [col, asc] = ORDEN[tabla]; return [...lista].sort((a, b) => (asc ? 1 : -1) * String(a[col] ?? '').localeCompare(String(b[col] ?? ''), 'es', { numeric: true })); };
  const soloSala = () => { if (!usuario || usuario.rol === 'unidad') throw new Error('Tu rol no permite esta acción.'); };
  return {
    demo: true,
    usuariosDemo: USUARIOS_DEMO.map(({ email, rol }) => ({ email, rol })),
    async sesion() { return usuario; },
    async entrar(email, clave) {
      const u = USUARIOS_DEMO.find((x) => x.email === email.trim().toLowerCase() && x.clave === clave);
      if (!u) throw new Error('Usuario o contraseña incorrectos.');
      const p = d.perfiles.find((x) => x.id === u.id);
      if (p && !p.activo) throw new Error('Tu usuario no tiene acceso activo. Pide al coordinador que te dé de alta.');
      usuario = { id: u.id, email: u.email, nombre: p?.nombre || u.nombre, rol: p?.rol || u.rol };
      sessionStorage.setItem(CLAVE + '-sesion', JSON.stringify(usuario));
      return usuario;
    },
    async salir() { usuario = null; sessionStorage.removeItem(CLAVE + '-sesion'); },
    async haySesion() { return !!usuario; },
    async cambiarClave() { throw new Error('En modo demostración no se cambian contraseñas.'); },
    async recuperar() { throw new Error('En modo demostración no se envían correos.'); },
    async yo() { return usuario?.id; },
    async dispositivos() { soloSala(); return [...d.dispositivos].sort((a, b) => b.inicio.localeCompare(a.inicio)); },
    async crearDispositivo(fila) { exige(['coordinador']); const n = { id: ++d.seq, inicio: ahora(), fin: null, activo: true, tipo: 'Preventivo', nivel: 0, ...fila }; d.dispositivos.push(n); anotar('dispositivos', n, 'Alta', fila); guardar('dispositivos'); return n; },
    async cambiarDispositivo(id, cambios) { exige(['coordinador']); const n = d.dispositivos.find((x) => x.id === id); Object.assign(n, cambios); anotar('dispositivos', n, 'Cambio', cambios); guardar('dispositivos'); return n; },
    async listar(tabla, disp) { soloSala(); return ordenar(d[tabla].filter((x) => x.dispositivo_id === disp), tabla); },
    async crear(tabla, fila) {
      exige(quienes(tabla)); validar(tabla, fila);
      const n = { id: ++d.seq, ...(DEFECTOS[tabla] || {}), ...(tabla !== 'repostajes' ? { actualizado: ahora() } : { fecha: ahora() }), ...(['incidencias', 'asistencias', 'organismos', 'comunicados', 'diario', 'mensajes'].includes(tabla) ? { hora: ahora() } : {}), ...fila };
      if (tabla === 'recursos') { n.estado_desde = ahora(); if (!fila.servicio) n.servicio = servicioPorTipo(n.tipo); }
      if (tabla === 'asignaciones') Object.assign(n, { activado: ahora(), activo: true });
      d[tabla].push(n); anotar(tabla, n, 'Alta', fila);
      if (tabla === 'asignaciones') {
        const r = d.recursos.find((x) => x.id === n.recurso_id); if (r && r.estado !== 'Activado') { cambiarRecurso(r, { estado: 'Activado' }); anotar('recursos', r, 'Cambio', { estado: 'Activado' }); }
        const i = d.incidencias.find((x) => x.id === n.incidencia_id); if (i?.estado === 'Abierta') { i.estado = 'En curso'; anotar('incidencias', i, 'Cambio', { estado: 'En curso' }); }
      }
      guardar(tabla); return n;
    },
    async cambiar(tabla, id, cambios) {
      exige(quienes(tabla));
      const n = d[tabla].find((x) => x.id === id);
      validar(tabla, { ...n, ...cambios });
      if (tabla === 'recursos') cambiarRecurso(n, cambios);
      else {
        if (tabla === 'incidencias' && cambios.estado) {
          cambios = { ...cambios, cerrada: cambios.estado === 'Cerrada' ? ahora() : null };
          if (cambios.estado === 'Cerrada') d.asignaciones.filter((a) => a.incidencia_id === id && a.activo).forEach((a) => Object.assign(a, { activo: false, fin: a.fin || ahora() }));
        }
        if (tabla === 'comunicados' && cambios.estado === 'Emitido' && n.estado !== 'Emitido') cambios = { ...cambios, emitido: ahora() };
        Object.assign(n, cambios, { actualizado: ahora() });
      }
      anotar(tabla, n, 'Cambio', cambios); guardar(tabla); return n;
    },
    async flota(tabla) { soloSala(); return ordenar(d[tabla], tabla); },
    async perfiles() { exige(['coordinador']); return ordenar(d.perfiles, 'recursos').sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')); },
    async cambiarPerfil(id, cambios) {
      exige(['coordinador']);
      if (id === usuario.id && ('rol' in cambios || 'activo' in cambios)) throw new Error('No puedes cambiar tu propio rol ni desactivarte.');
      const p = d.perfiles.find((x) => x.id === id); Object.assign(p, cambios); guardar('perfiles'); return p;
    },
    async rpc(nombre, args = {}) {
      if (!usuario) throw new Error('Sesión caducada.');
      if (nombre === 'unidad_servicio') return servicio();
      if (nombre === 'decidir_situacion') {
        if (!['coordinador', 'autoridad'].includes(usuario.rol)) throw new Error('Solo la dirección (coordinador o autoridad) puede cambiar la situación operativa.');
        const disp = d.dispositivos.find((x) => x.id === args.p_dispositivo && x.activo);
        if (!disp) throw new Error('El dispositivo no existe o está cerrado.');
        if (args.p_nivel != null && !(args.p_nivel >= 0 && args.p_nivel <= 3)) throw new Error('Situación operativa no válida.');
        const cambios = {}; if (args.p_nivel != null) cambios.nivel = args.p_nivel; if (args.p_objetivos != null) cambios.objetivos = args.p_objetivos;
        Object.assign(disp, cambios); anotar('dispositivos', disp, 'Cambio', cambios); guardar('dispositivos'); return disp;
      }
      const r = miRecurso();
      if (!r) throw new Error('Esta cuenta no está vinculada a ningún recurso activo.');
      if (nombre === 'unidad_estado') {
        if (!ESTADOS_UNIDAD.includes(args.nuevo)) throw new Error('Estado no permitido desde la unidad.');
        if (r.estado !== args.nuevo) { cambiarRecurso(r, { estado: args.nuevo }); anotar('recursos', r, 'Cambio', { estado: args.nuevo }); guardar('recursos'); }
        return servicio();
      }
      if (nombre === 'unidad_recibido') {
        const a = d.asignaciones.find((x) => x.recurso_id === r.id && x.activo);
        if (a && !a.recibido) { a.recibido = new Date().toISOString(); anotar('asignaciones', a, 'Cambio', { recibido: a.recibido }); guardar('asignaciones'); }
        return servicio();
      }
      if (nombre === 'unidad_mensaje') {
        const texto = String(args.p_texto || '').trim(), prioridad = args.p_prioridad || 'Rutina';
        if (!texto || texto.length > 500) throw new Error('El mensaje debe tener entre 1 y 500 caracteres.');
        if (!['Rutina', 'Urgente', 'Emergencia'].includes(prioridad)) throw new Error('Prioridad no válida.');
        const a = d.asignaciones.find((x) => x.recurso_id === r.id && x.activo);
        const n = { id: ++d.seq, dispositivo_id: r.dispositivo_id, hora: new Date().toISOString(), de: r.indicativo, para: 'Sala', canal: 'App', prioridad, texto, incidencia_id: a?.incidencia_id ?? null, actualizado: new Date().toISOString() };
        d.mensajes.push(n); anotar('mensajes', n, 'Alta', { de: n.de, texto }); guardar('mensajes');
        return servicio();
      }
      if (nombre === 'unidad_informe') {
        if (!RESULTADOS_INFORME.includes(args.p_resultado)) throw new Error('Resultado del informe no válido.');
        const a = asignacionParaInforme(r); if (!a) throw new Error('No hay ningún servicio reciente sobre el que informar.');
        const n = { id: ++d.seq, dispositivo_id: r.dispositivo_id, incidencia_id: a.incidencia_id, recurso_id: r.id, hora: new Date().toISOString(), resultado: args.p_resultado, atendidos: args.p_atendidos ?? null, texto: (args.p_texto || '').trim() || null, actualizado: new Date().toISOString() };
        d.informes.push(n); anotar('informes', n, 'Alta', { resultado: n.resultado }); guardar('informes');
        return servicio();
      }
      if (nombre === 'unidad_posicion') {
        cambiarRecurso(r, { lat: args.p_lat, lng: args.p_lng, pos_hora: ahora(), pos_precision: args.p_precision ?? null, pos_fuente: 'Móvil' });
        guardar('recursos'); return null;
      }
      throw new Error(`Función desconocida: ${nombre}`);
    },
    alCambiar(disp, aviso) {
      const f = (t) => aviso(t);
      oyentes.add(f);
      // Otras pestañas del mismo navegador (por ejemplo, la web móvil abierta al lado)
      const g = (e) => { if (e.key === CLAVE) { try { d = JSON.parse(e.newValue) || d; } catch { /* nada */ } aviso('todas'); } };
      addEventListener('storage', g);
      aviso(null, 'SUBSCRIBED');
      return () => { oyentes.delete(f); removeEventListener('storage', g); };
    },
    // La web móvil de demostración relee los datos guardados por la consola en otra pestaña
    releer() { try { d = JSON.parse(localStorage.getItem(CLAVE)) || d; } catch { /* nada */ } },
    reiniciar() { d = semilla(); guardar('todas'); },
  };
}

export async function crearMotor() {
  return config.supabaseUrl && config.supabaseAnonKey ? motorSupabase() : motorDemo();
}
