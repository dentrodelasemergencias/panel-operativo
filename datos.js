// Capa de datos. La aplicación solo habla con estas funciones; por debajo hay dos motores:
//  · Supabase (uso real): usuarios, permisos y bitácora los garantiza el servidor.
//  · Demostración: datos ficticios en localStorage de este navegador. Los permisos se imitan en
//    el navegador solo para que la demostración se comporte igual; no son seguridad real.
import { config } from './config.js';

export const TABLAS = ['recursos', 'incidencias', 'asistencias', 'sitac', 'bitacora'];
export const FLOTA = ['vehiculos', 'repostajes'];
const ORDEN = { recursos: ['indicativo', true], incidencias: ['hora', false], asistencias: ['hora', false], sitac: ['id', true], bitacora: ['hora', false], vehiculos: ['indicativo', true], repostajes: ['fecha', false] };

const traducir = (msg = '') => {
  if (/Invalid login credentials/i.test(msg)) return 'Usuario o contraseña incorrectos.';
  if (/Email not confirmed/i.test(msg)) return 'La cuenta aún no está confirmada.';
  if (/row-level security|permission denied|violates row-level/i.test(msg)) return 'Tu rol no permite esta acción.';
  if (/duplicate key|unique/i.test(msg)) return 'Ya existe un registro con ese identificador en este dispositivo.';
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
  let perfil = null;
  const cargarPerfil = async () => {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return (perfil = null);
    const { data, error } = await sb.from('perfiles').select('nombre, rol, activo').eq('id', user.id).maybeSingle();
    if (error) throw new Error(traducir(error.message));
    if (!data || !data.activo) { await sb.auth.signOut(); throw new Error('Tu usuario no tiene acceso activo. Pide al coordinador que te dé de alta.'); }
    return (perfil = { email: user.email, nombre: data.nombre, rol: data.rol });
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
    async salir() { await sb.auth.signOut(); perfil = null; },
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
    listar: (tabla, disp) => {
      const [col, asc] = ORDEN[tabla];
      return r(sb.from(tabla).select('*').eq('dispositivo_id', disp).order(col, { ascending: asc }).limit(tabla === 'bitacora' ? 300 : 1000));
    },
    crear: (tabla, fila) => r(sb.from(tabla).insert(fila).select().single()),
    cambiar: (tabla, id, cambios) => r(sb.from(tabla).update(cambios).eq('id', id).select().single()),
    flota: (tabla) => { const [col, asc] = ORDEN[tabla]; return r(sb.from(tabla).select('*').order(col, { ascending: asc }).limit(500)); },
    alCambiar(disp, aviso) {
      const canal = sb.channel(`disp-${disp}`);
      for (const t of TABLAS) canal.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `dispositivo_id=eq.${disp}` }, () => aviso(t));
      for (const t of FLOTA) canal.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => aviso(t));
      canal.subscribe((estado) => aviso(null, estado));
      return () => sb.removeChannel(canal);
    },
  };
}

// ---------------------------------------------------------------- Demostración
const CLAVE = 'panel-operativo-demo-v3';
const USUARIOS_DEMO = [
  { email: 'coordinacion@demo.es', clave: 'demo1234', nombre: 'Coordinación (demo)', rol: 'coordinador' },
  { email: 'operador@demo.es', clave: 'demo1234', nombre: 'Operador 1 (demo)', rol: 'operador' },
  { email: 'consulta@demo.es', clave: 'demo1234', nombre: 'Consulta (demo)', rol: 'consulta' },
];
const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
const dentroDe = (dias) => new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);

function semilla() {
  // Escenario ficticio en el casco histórico de Ferrol (A Coruña)
  const d = { seq: 100, dispositivos: [], recursos: [], incidencias: [], asistencias: [], sitac: [], bitacora: [], vehiculos: [], repostajes: [] };
  d.dispositivos.push({ id: 1, nombre: 'Demostración · Procesión nocturna', lugar: 'Ferrol, casco histórico', inicio: hace(180), fin: null, activo: true });
  const veh = [
    ['AMB-01', '4321KLM', 'SVA', 'En servicio', 148230, dentroDe(70), dentroDe(200)],
    ['AMB-02', '8765JHG', 'SVB', 'En servicio', 201550, dentroDe(13), dentroDe(110)],
    ['AMB-03', '1122LMN', 'SVB', 'En servicio', 96410, dentroDe(270), dentroDe(270)],
    ['AMB-04', '3344KJH', 'SVB', 'En taller', 233900, dentroDe(-9), dentroDe(25)],
    ['LOG-01', '5566HGF', 'Logística', 'Operativo', 61200, dentroDe(150), dentroDe(150)],
  ];
  veh.forEach(([indicativo, matricula, tipo, estado, km, itv, seguro], i) => d.vehiculos.push({ id: 200 + i, indicativo, matricula, tipo, estado, km, itv, seguro, notas: '', actualizado: hace(60) }));
  d.repostajes.push({ id: 300, vehiculo_id: 200, fecha: hace(26 * 60), litros: 52.4, importe: 84.36, km: 148100 }, { id: 301, vehiculo_id: 201, fecha: hace(50 * 60), litros: 47.9, importe: 77.12, km: 201300 });
  const rec = [
    ['SVA-1', 'SVA', 'En lugar', 'Plaza de Armas', '1 médico, 1 enfermero, 1 TES', 'Canal 1', 43.48365, -8.23525, 200],
    ['SVB-1', 'SVB', 'Traslado', 'Hacia hospital', '2 TES', 'Canal 1', 43.4875, -8.2265, 201],
    ['SVB-2', 'SVB', 'Disponible', 'Calle Real (base)', '2 TES', 'Canal 1', 43.48215, -8.23845, 202],
    ['PIE-A', 'Equipo a pie', 'Asignado', 'Tramo 3, calle Real', '2 socorristas', 'Canal 2', 43.48140, -8.23995, null],
    ['PIE-B', 'Equipo a pie', 'Disponible', 'Tramo 5, Dolores', '2 socorristas', 'Canal 2', 43.48050, -8.24205, null],
    ['PMA', 'PMA', 'Disponible', 'Plaza de Armas', '1 coordinador, 2 TES', 'Canal 1', 43.48335, -8.23460, null],
    ['LOG-1', 'Logística', 'Fuera de servicio', 'Base logística', '1 técnico', 'Canal 3', 43.48460, -8.23310, 204],
  ];
  rec.forEach(([indicativo, tipo, estado, ubicacion, dotacion, canal, lat, lng, vehiculo_id], i) => d.recursos.push({ id: i + 1, dispositivo_id: 1, indicativo, tipo, estado, ubicacion, dotacion, canal, lat, lng, vehiculo_id, actualizado: hace(5 + i) }));
  const inc = [
    [95, 'Calle Real, 20', 'Sanitaria', 2, 'Mareo por calor en zona de público.', 5, 'Cerrada', 43.48190, -8.23890],
    [52, 'Tramo 3', 'Extravío', 2, 'Menor separado de su familia; localizado.', 4, 'Cerrada', 43.48120, -8.24020],
    [24, 'Plaza de Armas, escalinata', 'Sanitaria', 1, 'Caída con traumatismo en escalinata.', 1, 'En curso', 43.48380, -8.23550],
    [11, 'Cruce Real / Iglesia', 'Seguridad', 2, 'Aglomeración en punto de paso. Avisada Policía Local.', null, 'Abierta', 43.48095, -8.24120],
    [4, 'Tramo 3', 'Sanitaria', 3, 'Herida leve en mano.', 4, 'En curso', 43.48150, -8.23975],
  ];
  inc.forEach(([min, lugar, tipo, prioridad, descripcion, recurso_id, estado, lat, lng], i) => d.incidencias.push({ id: i + 1, dispositivo_id: 1, hora: hace(min), lugar, tipo, prioridad, descripcion, recurso_id, estado, lat, lng, cerrada: estado === 'Cerrada' ? hace(min - 20) : null, actualizado: hace(min) }));
  const asi = [
    ['A-0101', 'Verde', 95, 'Alta in situ', '', 1],
    ['A-0102', 'Amarillo', 24, 'Traslado', 'Hospital de referencia', 3],
    ['A-0103', 'Verde', 4, 'Pendiente', '', 5],
  ];
  asi.forEach(([tarjeta, color, min, destino, hospital, incidencia_id], i) => d.asistencias.push({ id: i + 1, dispositivo_id: 1, tarjeta, color, hora: hace(min - 2), destino, hospital, incidencia_id, recurso_id: destino === 'Traslado' ? 2 : null, actualizado: hace(min) }));
  const ruta = [[-8.24260, 43.47990], [-8.24120, 43.48095], [-8.23995, 43.48140], [-8.23845, 43.48215], [-8.23700, 43.48290], [-8.23550, 43.48380]];
  d.sitac.push(
    { id: 400, dispositivo_id: 1, clase: 'Línea', simbolo: 'Itinerario de evacuación', nombre: 'Recorrido de la procesión', geometria: { type: 'LineString', coordinates: ruta }, visible: true },
    { id: 401, dispositivo_id: 1, clase: 'Zona', simbolo: 'Perímetro', nombre: 'Perímetro del dispositivo', geometria: { type: 'Polygon', coordinates: [[[-8.2440, 43.4790], [-8.2325, 43.4790], [-8.2325, 43.4852], [-8.2440, 43.4852], [-8.2440, 43.4790]]] }, visible: true },
    { id: 402, dispositivo_id: 1, clase: 'PMA', simbolo: 'PMA', nombre: 'PMA Plaza de Armas', geometria: { type: 'Point', coordinates: [-8.23460, 43.48335] }, visible: true },
    { id: 403, dispositivo_id: 1, clase: 'Punto', simbolo: 'Acceso', nombre: 'Acceso ambulancias (Rúa Concepción Arenal)', geometria: { type: 'Point', coordinates: [-8.23310, 43.48400] }, visible: true },
    { id: 404, dispositivo_id: 1, clase: 'Punto', simbolo: 'Punto de encuentro', nombre: 'Punto de encuentro de extraviados', geometria: { type: 'Point', coordinates: [-8.23750, 43.48330] }, visible: true },
    { id: 405, dispositivo_id: 1, clase: 'Punto', simbolo: 'Corte de vía', nombre: 'Corte de tráfico', geometria: { type: 'Point', coordinates: [-8.24300, 43.48120] }, visible: true },
  );
  d.bitacora.push({ id: 1, dispositivo_id: 1, tabla: 'dispositivos', registro_id: 1, accion: 'Alta', detalle: { nombre: d.dispositivos[0].nombre }, usuario_nombre: 'Coordinación (demo)', hora: hace(180) });
  return d;
}

function motorDemo() {
  let d;
  try { d = JSON.parse(localStorage.getItem(CLAVE)) || semilla(); } catch { d = semilla(); }
  let usuario = null;
  try { usuario = JSON.parse(sessionStorage.getItem(CLAVE + '-sesion')); } catch { usuario = null; }
  const oyentes = new Set();
  const guardar = (tabla) => {
    try { localStorage.setItem(CLAVE, JSON.stringify(d)); } catch { /* almacenamiento lleno o bloqueado: la demo sigue en memoria */ }
    oyentes.forEach((f) => f(tabla));
  };
  const exige = (roles) => { if (!usuario || !roles.includes(usuario.rol)) throw new Error('Tu rol no permite esta acción.'); };
  const anotar = (tabla, fila, accion, detalle) => d.bitacora.unshift({ id: ++d.seq, dispositivo_id: tabla === 'dispositivos' ? fila.id : fila.dispositivo_id, tabla, registro_id: fila.id, accion, detalle, usuario_nombre: usuario?.nombre, hora: new Date().toISOString() });
  const validar = (tabla, fila) => {
    if (tabla === 'asistencias') {
      if (!/^[A-Za-z0-9-]{1,20}$/.test(fila.tarjeta || '')) throw new Error('El número de tarjeta solo admite letras, números y guiones (sin espacios ni nombres).');
      if (d.asistencias.some((a) => a.dispositivo_id === fila.dispositivo_id && a.tarjeta === fila.tarjeta && a.id !== fila.id)) throw new Error('Ya existe un registro con ese identificador en este dispositivo.');
    }
    if (tabla === 'repostajes' && !(fila.litros > 0 && fila.litros < 500)) throw new Error('Los litros deben estar entre 0 y 500.');
    if (tabla === 'vehiculos' && d.vehiculos.some((v) => v.indicativo === fila.indicativo && v.id !== fila.id)) throw new Error('Ya existe un vehículo con ese indicativo.');
    if (tabla === 'recursos' && d.recursos.some((r) => r.dispositivo_id === fila.dispositivo_id && r.indicativo === fila.indicativo && r.id !== fila.id)) throw new Error('Ya existe un registro con ese identificador en este dispositivo.');
  };
  return {
    demo: true,
    usuariosDemo: USUARIOS_DEMO.map(({ email, rol }) => ({ email, rol })),
    async sesion() { return usuario; },
    async entrar(email, clave) {
      const u = USUARIOS_DEMO.find((x) => x.email === email.trim().toLowerCase() && x.clave === clave);
      if (!u) throw new Error('Usuario o contraseña incorrectos.');
      usuario = { email: u.email, nombre: u.nombre, rol: u.rol };
      sessionStorage.setItem(CLAVE + '-sesion', JSON.stringify(usuario));
      return usuario;
    },
    async salir() { usuario = null; sessionStorage.removeItem(CLAVE + '-sesion'); },
    async haySesion() { return !!usuario; },
    async cambiarClave() { throw new Error('En modo demostración no se cambian contraseñas.'); },
    async recuperar() { throw new Error('En modo demostración no se envían correos.'); },
    async dispositivos() { return [...d.dispositivos].sort((a, b) => b.inicio.localeCompare(a.inicio)); },
    async crearDispositivo(fila) { exige(['coordinador']); const n = { id: ++d.seq, inicio: new Date().toISOString(), fin: null, activo: true, ...fila }; d.dispositivos.push(n); anotar('dispositivos', n, 'Alta', fila); guardar('dispositivos'); return n; },
    async cambiarDispositivo(id, cambios) { exige(['coordinador']); const n = d.dispositivos.find((x) => x.id === id); Object.assign(n, cambios); anotar('dispositivos', n, 'Cambio', cambios); guardar('dispositivos'); return n; },
    async listar(tabla, disp) {
      const [col, asc] = ORDEN[tabla];
      return d[tabla].filter((x) => x.dispositivo_id === disp).sort((a, b) => (asc ? 1 : -1) * String(a[col]).localeCompare(String(b[col]), 'es', { numeric: true }));
    },
    async crear(tabla, fila) {
      exige(tabla === 'vehiculos' ? ['coordinador'] : ['coordinador', 'operador']); validar(tabla, fila);
      const ahora = new Date().toISOString();
      const n = { id: ++d.seq, ...(tabla !== 'repostajes' ? { actualizado: ahora } : { fecha: ahora }), ...(['incidencias', 'asistencias'].includes(tabla) ? { hora: ahora } : {}), ...fila };
      d[tabla].push(n); anotar(tabla, n, 'Alta', fila); guardar(tabla); return n;
    },
    async cambiar(tabla, id, cambios) {
      exige(tabla === 'vehiculos' ? ['coordinador'] : ['coordinador', 'operador']);
      const n = d[tabla].find((x) => x.id === id);
      validar(tabla, { ...n, ...cambios });
      if (tabla === 'incidencias' && cambios.estado) cambios = { ...cambios, cerrada: cambios.estado === 'Cerrada' ? new Date().toISOString() : null };
      Object.assign(n, cambios, { actualizado: new Date().toISOString() });
      anotar(tabla, n, 'Cambio', cambios); guardar(tabla); return n;
    },
    async flota(tabla) {
      const [col, asc] = ORDEN[tabla];
      return [...d[tabla]].sort((a, b) => (asc ? 1 : -1) * String(a[col]).localeCompare(String(b[col]), 'es', { numeric: true }));
    },
    alCambiar(disp, aviso) {
      const f = (t) => aviso(t);
      oyentes.add(f);
      // Otras pestañas del mismo navegador
      const g = (e) => { if (e.key === CLAVE) { try { d = JSON.parse(e.newValue) || d; } catch { /* nada */ } aviso('todas'); } };
      addEventListener('storage', g);
      aviso(null, 'SUBSCRIBED');
      return () => { oyentes.delete(f); removeEventListener('storage', g); };
    },
    reiniciar() { d = semilla(); guardar('todas'); },
  };
}

export async function crearMotor() {
  return config.supabaseUrl && config.supabaseAnonKey ? motorSupabase() : motorDemo();
}
