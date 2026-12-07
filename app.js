// Panel operativo · consola de sala (central de despacho, CECOP y PMA)
// Sin dependencias salvo Leaflet para el mapa. Todo el HTML se escapa con esc().
import { config } from './config.js';
import { crearMotor, TABLAS, FLOTA, FASES, LIBRES } from './datos.js';

const $app = document.getElementById('app');
// Enlace que llega por correo (invitación o recuperación de contraseña). Se lee antes de que nada toque el ancla.
const ENLACE = (() => {
  const h = new URLSearchParams(location.hash.slice(1));
  const q = new URLSearchParams(location.search);
  return { tipo: h.get('type') || q.get('type'), error: h.get('error_code') || q.get('error_code') };
})();
const E = {
  motor: null, usuario: null, dispositivos: [], disp: null, perfiles: [],
  d: Object.fromEntries([...TABLAS, ...FLOTA].map((t) => [t, []])),
  mapa: null, capas: null, vistaMapa: {}, modo: null, sel: null, filtroInc: 'activas', filtroRec: 'todos', filtroCanal: '', buscaDir: '',
  visibles: { recursos: true, incidencias: true, sitac: true }, nueva: null, desconectar: null,
};

// ---------------------------------------------------------------- utilidades
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = 'Europe/Madrid';
const fmtHora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const fmtHoraS = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: TZ });
const fmtFecha = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ });
const fmtNum = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const hora = (iso) => (iso ? fmtHora.format(new Date(iso)) : '—');
const fecha = (iso) => (iso ? fmtFecha.format(new Date(iso)) : '—');
const seg = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
// Duración legible: 0:42, 12:05, 1 h 03
const dur = (s) => { if (s == null || Number.isNaN(s)) return '—'; s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const entre = (a, b) => (a && b ? (new Date(b) - new Date(a)) / 1000 : null);
// Cronómetro vivo: el reloj de la barra lo actualiza cada segundo
const crono = (iso, umbral) => (iso ? `<span class="crono tabular" data-desde="${esc(iso)}"${umbral ? ` data-umbral="${umbral}"` : ''}>${dur(seg(iso))}</span>` : '—');
const cls = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-');
const est = (s) => `<span class="estado e-${cls(s)}">${esc(s)}</span>`;
const prio = (p) => `<span class="prio p${p}" title="Prioridad ${['', 'alta', 'media', 'baja'][p]}">${p}</span>`;
const opciones = (lista, actual, vacio) => (vacio !== undefined ? `<option value="">${esc(vacio)}</option>` : '') + lista.map((o) => {
  const [v, t] = Array.isArray(o) ? o : [o, o];
  return `<option value="${esc(v)}"${String(v) === String(actual ?? '') ? ' selected' : ''}>${esc(t)}</option>`;
}).join('');
const puedeEditar = () => ['coordinador', 'operador'].includes(E.usuario?.rol);
const esCoord = () => E.usuario?.rol === 'coordinador';
const dis = (cond = !puedeEditar()) => (cond ? ' disabled' : '');
const porId = (t, id) => E.d[t].find((x) => String(x.id) === String(id));
const diasHasta = (f) => (f ? Math.ceil((new Date(f) - new Date()) / 86400000) : null);
const codInc = (i) => `INC-${String(i.id).padStart(4, '0')}`;
const km = (a, b) => { // distancia en línea recta (haversine)
  if (a?.lat == null || b?.lat == null) return null;
  const r = (x) => (x * Math.PI) / 180, R = 6371;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  return 2 * R * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2));
};
const fmtKm = (k) => (k == null ? '' : k < 1 ? `${Math.round(k * 1000)} m` : `${fmtNum.format(Math.round(k * 10) / 10)} km`);
const dispActual = () => E.dispositivos.find((x) => x.id === E.disp);

const L_TIPOS_REC = ['SVB', 'SVA', 'SVAE', 'Equipo a pie', 'Moto', 'PMA', 'Puesto sanitario', 'Bomberos', 'Policía', 'Protección Civil', 'Mando', 'Logística', 'Otro'];
const L_EST_REC = ['Disponible', 'Activado', 'En camino', 'En lugar', 'Traslado', 'En hospital', 'Regreso', 'Fuera de servicio'];
const SUBTIPOS = {
  Sanitaria: ['Enfermedad súbita', 'Traumatismo', 'Parada cardiorrespiratoria', 'Inconsciente', 'Dificultad respiratoria', 'Golpe de calor', 'Intoxicación', 'Parto', 'Crisis de ansiedad'],
  Incendio: ['Urbano', 'Industrial', 'Vehículo', 'Forestal', 'Conato', 'Humo'],
  Rescate: ['Derrumbe de estructura', 'Persona atrapada', 'Rescate en altura', 'Rescate acuático', 'Ascensor'],
  Tráfico: ['Accidente con heridos', 'Accidente sin heridos', 'Atropello', 'Obstáculo en la vía', 'Corte de vía'],
  Seguridad: ['Aglomeración', 'Altercado', 'Objeto sospechoso', 'Robo', 'Amenaza'],
  Extravío: ['Menor extraviado', 'Persona mayor desorientada', 'Persona desaparecida'],
  Meteorológica: ['Viento', 'Lluvia intensa', 'Inundación', 'Nieve', 'Tormenta'],
  'Mercancías peligrosas': ['Fuga de gas', 'Derrame', 'Nube tóxica'],
  Logística: ['Suministro', 'Avería', 'Abastecimiento'],
  Información: ['Consulta', 'Aviso'],
  Otra: [],
};
const L_TIPOS_INC = Object.keys(SUBTIPOS);
const L_ORIGEN = ['Llamada', 'Radio', 'Presencial', 'Aviso interno', 'Otro'];
const L_EST_INC = ['Abierta', 'En curso', 'Cerrada'];
const L_COLORES = ['Rojo', 'Amarillo', 'Verde', 'Negro'];
const L_DESTINOS = ['Pendiente', 'Alta in situ', 'Traslado', 'Rechaza asistencia', 'Exitus'];
const L_TIPOS_VEH = ['SVB', 'SVA', 'SVAE', 'Transporte programado', 'Vehículo de intervención', 'Logística', 'Otro'];
const L_EST_VEH = ['Operativo', 'En servicio', 'En taller', 'Baja'];
const L_TIPOS_ORG = ['Sanitario', 'Bomberos', 'Policía', 'Protección Civil', 'Administración', 'Servicios básicos', 'Voluntariado', 'Otro'];
const L_EST_ORG = ['Alertado', 'Movilizado', 'En zona', 'Retirado'];
const L_TIPOS_COM = ['Interno', 'Organismos', 'Población', 'Prensa'];
const L_CLASE_DIARIO = ['Situación', 'Información', 'Decisión', 'Orden', 'Solicitud'];
const L_AMBITOS = ['CECOP', 'PMA', 'Sector', 'Grupo de acción'];
const L_FUNCIONES = ['Director del plan', 'Jefe de sala', 'Director del PMA', 'Jefe sanitario', 'Jefe de seguridad', 'Jefe de intervención', 'Jefe de logística', 'Jefe de sector', 'Comunicaciones', 'Enlace con el CECOP', 'Gabinete de información'];
const L_SISTEMAS = ['DMR', 'TETRA', 'Analógico', 'Telefonía', 'Otro'];
const L_PRIO_MSJ = ['Rutina', 'Urgente', 'Emergencia'];
const L_TIPO_DISP = ['Preventivo', 'Emergencia', 'Simulacro'];
const NIVELES = [
  [0, 'Situación 0', 'Seguimiento y alerta. Se atiende con los medios ordinarios.'],
  [1, 'Situación 1', 'Emergencia que requiere activar el plan con los medios propios.'],
  [2, 'Situación 2', 'Se necesitan medios extraordinarios o de otras administraciones.'],
  [3, 'Situación 3', 'Emergencia de interés nacional.'],
];
const ROLES = [['coordinador', 'Coordinación (jefe de sala)'], ['operador', 'Operador de sala'], ['consulta', 'Consulta (solo lectura)'], ['unidad', 'Unidad móvil']];
const SIMBOLOS = {
  Punto: ['PMA', 'CECOP', 'Puesto de mando', 'Área de triaje', 'Área de socorro', 'Nido de ambulancias', 'Área base', 'Centro de recepción', 'Punto de control', 'Acceso', 'Punto de encuentro', 'Helisuperficie', 'Hospital', 'Peligro', 'Corte de vía', 'Punto'],
  Zona: ['Sector', 'Zona caliente', 'Zona templada', 'Zona fría', 'Perímetro'],
  Línea: ['Itinerario de evacuación', 'Perímetro'],
};
const ABREV = { PMA: 'PMA', CECOP: 'CECOP', 'Puesto de mando': 'PM', 'Área de triaje': 'TRIAJE', 'Área de socorro': 'ASO', 'Nido de ambulancias': 'NIDO', 'Área base': 'BASE', 'Centro de recepción': 'CRV', 'Punto de control': 'CTRL', Acceso: 'ACC', 'Punto de encuentro': 'PE', Helisuperficie: 'H', Hospital: 'HOSP', Peligro: '!', 'Corte de vía': 'CORTE', Punto: '•' };
const COLOR_ZONA = { 'Zona caliente': '#EF4E4E', 'Zona templada': '#F2A33A', 'Zona fría': '#2BB673', Perímetro: '#FF6B00', Sector: '#A07CFF', 'Itinerario de evacuación': '#3D7BFF' };

// Datos derivados
const asigActivas = (incId) => E.d.asignaciones.filter((a) => a.activo && (incId == null || a.incidencia_id === incId));
const asigDeRecurso = (recId) => E.d.asignaciones.find((a) => a.activo && a.recurso_id === recId);
const pendiente = (i) => i.estado !== 'Cerrada' && !asigActivas(i.id).length;
const ordenCola = (a, b) => pendiente(b) - pendiente(a) || a.prioridad - b.prioridad || a.hora.localeCompare(b.hora);
const incActivas = () => E.d.incidencias.filter((i) => i.estado !== 'Cerrada').sort(ordenCola);
const ocupado = (r) => !['Disponible', 'Fuera de servicio'].includes(r.estado);
const gps = (r) => {
  if (r.lat == null) return '<span class="gps gps--no" title="Sin posición">Sin posición</span>';
  if (r.pos_fuente !== 'Móvil') return `<span class="gps gps--manual" title="Situado a mano ${esc(hora(r.pos_hora))}">Manual</span>`;
  const s = seg(r.pos_hora); const c = s < 120 ? 'ok' : s < 600 ? 'viejo' : 'perdido';
  return `<span class="gps gps--${c}" title="Posición del móvil, hace ${esc(dur(s))}">GPS ${s < 120 ? 'en vivo' : `hace ${dur(s)}`}</span>`;
};
const tRespuesta = (i) => { // de la alta de la incidencia a la llegada del primer recurso
  const llegadas = E.d.asignaciones.filter((a) => a.incidencia_id === i.id && a.en_lugar).map((a) => a.en_lugar).sort();
  return llegadas.length ? entre(i.hora, llegadas[0]) : null;
};

function aviso(texto, error = false) {
  const el = document.createElement('div');
  el.className = `aviso${error ? ' aviso--error' : ''}`;
  el.setAttribute('role', error ? 'alert' : 'status');
  el.textContent = texto;
  document.getElementById('avisos').append(el);
  setTimeout(() => { el.dataset.sale = ''; setTimeout(() => el.remove(), 320); }, error ? 6000 : 3200);
}
async function intenta(fn, ok) {
  try { const r = await fn(); if (ok) aviso(ok); return r; } catch (e) { aviso(e.message || String(e), true); return null; }
}

const LOGO = `<span class="logo"><img src="marca/DDE_isotipo_192.png" width="26" height="26" alt="" /></span>`;
const LOGO_GRANDE = `<div class="acceso__logo"><img src="marca/DDE_logo_360.png" srcset="marca/DDE_logo_540.png 1.5x" width="240" height="56" alt="${esc(config.entidad || 'Panel operativo')}" /></div>`;

// ---------------------------------------------------------------- acceso
function pantallaAcceso(error = '') {
  const demo = E.motor.demo;
  $app.innerHTML = `
  <main id="principal" class="acceso">
    <form class="acceso__caja" id="f-acceso" novalidate>
      ${LOGO_GRANDE}
      <div class="acceso__marca"><h1>${esc(config.nombre)}</h1><p>Acceso restringido al personal autorizado</p></div>
      <label class="campo"><span>Correo</span><input name="email" type="email" autocomplete="username" required spellcheck="false" placeholder="nombre@entidad.es" /></label>
      <label class="campo"><span>Contraseña</span><input name="clave" type="password" autocomplete="current-password" required /></label>
      <p class="acceso__error" id="acceso-error" role="alert">${esc(error)}</p>
      <button class="btn btn--prim" type="submit">Entrar</button>
      ${demo ? '' : '<button class="enlace" type="button" id="olvido">¿Has olvidado la contraseña?</button>'}
      ${demo ? `<div class="demo-nota"><strong>Modo demostración</strong>Simulacro ficticio guardado solo en este navegador. Contraseña de todas las cuentas: <code>demo1234</code>
        <div class="fila">${E.motor.usuariosDemo.filter((u) => u.rol !== 'unidad').map((u) => `<button type="button" class="btn btn--peq" data-demo="${esc(u.email)}">Entrar como ${esc(u.rol)}</button>`).join('')}</div>
        <span>Web móvil de las unidades: <a href="movil.html">movil.html</a> (cuenta unidad@demo.es)</span></div>` : ''}
      <p class="acceso__pie"><a href="movil.html">Acceso de unidades (móvil)</a>${config.web ? `<a href="${esc(config.web)}">Volver a la web</a><a href="${esc(config.web)}privacidad/">Privacidad</a><a href="${esc(config.web)}aviso-legal/">Aviso legal</a>` : ''}</p>
    </form>
  </main>`;
  const f = document.getElementById('f-acceso');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Entrando…';
    try {
      E.usuario = await E.motor.entrar(f.email.value.trim(), f.clave.value);
      await arrancar();
    } catch (e) {
      document.getElementById('acceso-error').textContent = e.message;
      btn.disabled = false; btn.textContent = 'Entrar';
      f.clave.focus();
    }
  });
  document.getElementById('olvido')?.addEventListener('click', async (ev) => {
    const $err = document.getElementById('acceso-error'); const email = f.email.value.trim();
    if (!f.email.checkValidity() || !email) { $err.textContent = 'Escribe tu correo y vuelve a pulsar «¿Has olvidado la contraseña?».'; f.email.focus(); return; }
    ev.currentTarget.disabled = true;
    try { await E.motor.recuperar(email); $err.classList.add('acceso__ok'); $err.textContent = 'Si ese correo tiene acceso, recibirás un enlace para crear una contraseña nueva.'; }
    catch (e) { $err.textContent = e.message; ev.currentTarget.disabled = false; }
  });
  f.querySelectorAll('[data-demo]').forEach((b) => b.addEventListener('click', () => { f.email.value = b.dataset.demo; f.clave.value = 'demo1234'; f.requestSubmit(); }));
  f.email.focus();
}

// Primera contraseña (invitación) o contraseña nueva (recuperación)
function pantallaClave(tipo) {
  const nueva = tipo === 'invite';
  $app.innerHTML = `
  <main id="principal" class="acceso">
    <form class="acceso__caja" id="f-clave" novalidate>
      ${LOGO_GRANDE}
      <div class="acceso__marca"><h1>${nueva ? 'Crea tu contraseña' : 'Contraseña nueva'}</h1><p>${nueva ? 'Es tu primer acceso al panel.' : 'Elige una contraseña distinta de la anterior.'} Mínimo 12 caracteres; mejor una frase que no uses en otro sitio.</p></div>
      <label class="campo"><span>Contraseña</span><input name="clave" type="password" autocomplete="new-password" minlength="12" required /></label>
      <label class="campo"><span>Repite la contraseña</span><input name="clave2" type="password" autocomplete="new-password" minlength="12" required /></label>
      <p class="acceso__error" id="clave-error" role="alert"></p>
      <button class="btn btn--prim" type="submit">Guardar y entrar</button>
    </form>
  </main>`;
  const f = document.getElementById('f-clave'); const $err = document.getElementById('clave-error');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (f.clave.value.length < 12) { $err.textContent = 'La contraseña debe tener al menos 12 caracteres.'; f.clave.focus(); return; }
    if (f.clave.value !== f.clave2.value) { $err.textContent = 'Las dos contraseñas no coinciden.'; f.clave2.focus(); return; }
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Guardando…';
    try { E.usuario = await E.motor.cambiarClave(f.clave.value); aviso('Contraseña guardada'); await arrancar(); }
    catch (e) { $err.textContent = e.message; btn.disabled = false; btn.textContent = 'Guardar y entrar'; }
  });
  f.clave.focus();
}

// La cuenta de una unidad no usa la consola: se le envía a la web móvil
function pantallaUnidad() {
  $app.innerHTML = `<main id="principal" class="acceso"><div class="acceso__caja">${LOGO_GRANDE}
    <div class="acceso__marca"><h1>Cuenta de unidad</h1><p>Esta cuenta es de una unidad móvil. Usa la web de unidades para ver tu servicio, cambiar de estado y enviar tu posición.</p></div>
    <a class="btn btn--prim" href="movil.html">Abrir la web de unidades</a>
    <button class="btn" type="button" id="salir-unidad">Salir</button></div></main>`;
  document.getElementById('salir-unidad').addEventListener('click', async () => { await E.motor.salir(); E.usuario = null; pantallaAcceso(); });
}

// ---------------------------------------------------------------- carga de datos
async function cargarTodo() {
  E.dispositivos = await E.motor.dispositivos();
  const guardado = Number(localStorage.getItem('panel-disp')) || null;
  const activos = E.dispositivos.filter((x) => x.activo);
  E.disp = (E.dispositivos.find((x) => x.id === guardado) || activos[0] || E.dispositivos[0])?.id ?? null;
  await Promise.all([...TABLAS.map(recargar), ...FLOTA.map(recargar), cargarPerfiles()]);
}
async function cargarPerfiles() { E.perfiles = esCoord() ? (await intenta(() => E.motor.perfiles())) || [] : []; }
async function recargar(t) {
  if (t === 'dispositivos') { E.dispositivos = await E.motor.dispositivos(); return; }
  if (t === 'perfiles') return cargarPerfiles();
  if (FLOTA.includes(t)) { E.d[t] = await E.motor.flota(t); return; }
  E.d[t] = E.disp ? await E.motor.listar(t, E.disp) : [];
}
// Agrupa los avisos de tiempo real que llegan seguidos (una asignación cambia 3 tablas a la vez)
let pendientesRecarga = new Set(), temporizador = null;
function suscribir() {
  E.desconectar?.();
  if (!E.disp) return;
  E.desconectar = E.motor.alCambiar(E.disp, (t, estado) => {
    if (estado) { const c = document.getElementById('conexion'); if (c) { const ok = estado === 'SUBSCRIBED'; c.dataset.estado = ok ? 'ok' : 'mal'; c.lastChild.textContent = ok ? 'En directo' : 'Reconectando…'; } return; }
    if (!t) return;
    if (t === 'todas') [...TABLAS, ...FLOTA, 'dispositivos'].forEach((x) => pendientesRecarga.add(x)); else pendientesRecarga.add(t);
    pendientesRecarga.add('bitacora');
    clearTimeout(temporizador);
    temporizador = setTimeout(async () => {
      const lista = [...pendientesRecarga]; pendientesRecarga = new Set();
      await Promise.all(lista.map(recargar)); pintar(true);
    }, 150);
  });
}
async function recargarTras(...tablas) { await Promise.all([...new Set([...tablas, 'bitacora'])].map(recargar)); pintar(true); }

async function arrancar() {
  if (E.usuario?.rol === 'unidad') return pantallaUnidad();
  await cargarTodo();
  suscribir();
  if (!location.hash) location.hash = puedeEditar() ? '#sala' : '#cecop';
  pintar();
}

// ---------------------------------------------------------------- estructura
const MENU = [
  ['Operación', [['sala', 'Despacho'], ['mapa', 'Mapa · SITAC']]],
  ['Coordinación', [['cecop', 'CECOP'], ['pma', 'PMA'], ['comunicaciones', 'Comunicaciones']]],
  ['Registros', [['incidencias', 'Incidencias'], ['recursos', 'Recursos'], ['victimas', 'Víctimas'], ['bitacora', 'Bitácora'], ['informe', 'Informe']]],
  ['Administración', [['flota', 'Flota'], ['dispositivos', 'Dispositivos'], ['usuarios', 'Usuarios']]],
];
const SOLO_COORD = ['dispositivos', 'usuarios'];
const vistaActual = () => { const v = (location.hash.slice(1) || 'sala').split('?')[0]; return (SOLO_COORD.includes(v) && !esCoord()) ? 'sala' : v; };

function pintar(soloDatos = false) {
  if (!E.usuario) return;
  const v = vistaActual();
  if (!document.querySelector('.consola')) pintarConsola();
  actualizarBarra();
  const main = document.getElementById('principal');
  const html = (VISTAS[v] || VISTAS.sala)();
  // Repintado parcial: se sustituyen solo las regiones de datos y nunca la que tiene el foco
  // (así no se pierde lo que se está escribiendo ni el mapa).
  if (soloDatos && main.dataset.vista === v) {
    const t = document.createElement('template'); t.innerHTML = html;
    const foco = document.activeElement;
    const editando = foco?.matches?.('input:not([type=checkbox]):not([type=radio]), select, textarea') ? foco : null;
    main.querySelectorAll('[data-region]').forEach((el) => {
      if (editando && el.contains(editando)) return;
      const nuevo = t.content.querySelector(`[data-region="${el.dataset.region}"]`);
      if (nuevo && nuevo.innerHTML !== el.innerHTML) el.innerHTML = nuevo.innerHTML;
    });
    actualizarMapa();
    return;
  }
  desmontarMapa();
  main.dataset.vista = v;
  const titulo = MENU.flatMap(([, items]) => items).find(([id]) => id === v)?.[1] || '';
  main.innerHTML = `<h1 class="oculto" id="titulo-vista">${esc(titulo)}</h1>${html}`;
  document.title = `${titulo} · ${config.nombre}`;
  if (main.querySelector('#mapa')) montarMapa();
  despuesDePintar(v);
}

function pintarConsola() {
  const u = E.usuario;
  $app.innerHTML = `
  <div class="consola">
    <header class="barra">
      <div class="barra__marca">${LOGO}<div>${esc(config.nombre)}<small>${esc(config.entidad || '')}</small></div></div>
      <label class="barra__disp"><span class="oculto">Dispositivo activo</span><select id="sel-disp" aria-label="Dispositivo activo"></select></label>
      <span id="barra-estado" class="barra__estado"></span>
      <span class="barra__esp"></span>
      <span class="conexion" id="conexion" data-estado="ok"><span>En directo</span></span>
      <time class="reloj tabular" id="reloj" aria-label="Hora actual"></time>
      <div class="usuario">${esc(u.nombre)}<small>${esc(ROLES.find((r) => r[0] === u.rol)?.[1] || u.rol)}</small></div>
      <button class="btn btn--peq" id="salir" type="button">Salir</button>
    </header>
    <nav class="menu" aria-label="Secciones" id="menu"></nav>
    <main id="principal" tabindex="-1" aria-labelledby="titulo-vista"></main>
  </div>`;
  document.getElementById('salir').addEventListener('click', async () => { E.desconectar?.(); await E.motor.salir(); E.usuario = null; desmontarMapa(); history.replaceState(null, '', location.pathname); pantallaAcceso(); });
  const sel = document.getElementById('sel-disp');
  sel.addEventListener('change', async () => {
    E.disp = Number(sel.value); localStorage.setItem('panel-disp', E.disp);
    E.vistaMapa = {}; E.sel = null; await Promise.all(TABLAS.map(recargar)); suscribir(); document.getElementById('principal').dataset.vista = ''; pintar();
  });
  const tic = () => {
    const r = document.getElementById('reloj'); if (r) r.textContent = fmtHoraS.format(new Date());
    document.querySelectorAll('[data-desde]').forEach((el) => {
      const s = seg(el.dataset.desde); el.textContent = dur(s);
      if (el.dataset.umbral) el.classList.toggle('crono--alerta', s > Number(el.dataset.umbral));
    });
  };
  tic(); clearInterval(E.reloj); E.reloj = setInterval(tic, 1000);
}

function actualizarBarra() {
  const v = vistaActual();
  const pend = E.d.incidencias.filter(pendiente).length;
  const activas = E.d.incidencias.filter((i) => i.estado !== 'Cerrada').length;
  const avisosFlota = E.d.vehiculos.filter((x) => x.estado !== 'Baja' && [x.itv, x.seguro].some((f) => f && diasHasta(f) < 0)).length;
  const sinEvacuar = E.d.asistencias.filter((a) => a.destino === 'Pendiente' && ['Rojo', 'Amarillo'].includes(a.color)).length;
  const inactivos = E.perfiles.filter((p) => !p.activo).length;
  const cuentas = { sala: [pend, pend > 0, 'pendientes de recurso'], incidencias: [activas, false, 'activas'], pma: [sinEvacuar, sinEvacuar > 0, 'víctimas graves sin evacuar'],
    flota: [avisosFlota, avisosFlota > 0, 'avisos de ITV o seguro'], usuarios: [inactivos, inactivos > 0, 'cuentas pendientes de activar'], recursos: [E.d.recursos.filter((r) => r.estado === 'Disponible').length, false, 'disponibles'] };
  document.getElementById('menu').innerHTML = MENU.map(([grupo, items]) => {
    const vis = items.filter(([id]) => !SOLO_COORD.includes(id) || esCoord());
    if (!vis.length) return '';
    return `<p class="menu__grupo">${grupo}</p>${vis.map(([id, t]) => {
      const c = cuentas[id];
      return `<a href="#${id}"${id === v ? ' aria-current="page"' : ''}><span>${t}</span>${c && c[0] ? `<span class="cuenta tabular${c[1] ? ' cuenta--alerta' : ''}" title="${c[0]} ${c[2]}">${c[0]}</span>` : ''}</a>`;
    }).join('')}`;
  }).join('') + `<div class="menu__pie">${E.motor.demo ? 'Datos ficticios de demostración. ' : ''}Sin filiaciones: víctimas solo por tarjeta de triaje. Tecla <kbd>N</kbd>: nueva incidencia.</div>`;
  const sel = document.getElementById('sel-disp');
  const nuevo = E.dispositivos.length ? opciones(E.dispositivos.map((x) => [x.id, `${x.nombre}${x.activo ? '' : ' (cerrado)'}`]), E.disp) : '<option>Sin dispositivos</option>';
  if (sel.innerHTML !== nuevo && document.activeElement !== sel) sel.innerHTML = nuevo;
  const dsp = dispActual();
  document.getElementById('barra-estado').innerHTML = dsp ? `${dsp.tipo === 'Simulacro' ? '<span class="etiqueta etiqueta--simulacro" title="Ejercicio: no es una emergencia real">Simulacro</span>' : ''}
    <a class="nivel n${dsp.nivel ?? 0}" href="#cecop" title="${esc(NIVELES[dsp.nivel ?? 0][2])}">${esc(NIVELES[dsp.nivel ?? 0][1])}</a>
    ${E.motor.demo ? '<span class="etiqueta etiqueta--demo" title="Datos ficticios guardados en este navegador">Demostración</span>' : ''}` : '';
}

const sinDisp = () => `<div class="vista"><div class="caja vacio">No hay ningún dispositivo. ${esCoord() ? '<a href="#dispositivos">Crea el primero</a>.' : 'Pide al coordinador que cree uno.'}</div></div>`;

// ================================================================ DESPACHO (central)
function vistaSala() {
  if (!E.disp) return sinDisp();
  return `
  <div class="sala">
    <datalist id="lista-sectores">${opciones(sectores())}</datalist>
    <section class="sala__cola" aria-label="Incidencias">
      ${puedeEditar() ? formNueva() : ''}
      <div data-region="cola">${regionCola()}</div>
    </section>
    <section class="sala__centro" aria-label="Situación">
      <div class="franja" data-region="franja">${regionFranja()}</div>
      <div class="mapa-zona">
        <div id="mapa" role="application" aria-label="Mapa de despacho"></div>
        ${herramientasMapa(false)}
        <div id="dibujo"></div>
        <div data-region="detalle">${regionDetalle()}</div>
      </div>
    </section>
    <section class="sala__recursos" aria-label="Tablero de recursos" data-region="tablero">${regionTablero()}</section>
  </div>`;
}

function formNueva() {
  const n = E.nueva || {};
  return `<form class="alta" id="f-nueva" aria-label="Nueva incidencia" autocomplete="off">
    <div class="alta__cab"><h2>Nueva incidencia</h2><kbd title="Pulsa N fuera de un campo para venir aquí">N</kbd></div>
    <label class="campo ancho"><span>Lugar *</span><input name="lugar" required maxlength="120" placeholder="Calle y número, tramo, punto kilométrico…" /></label>
    <div class="alta__fila">
      <label class="campo"><span>Tipo</span><select name="tipo">${opciones(L_TIPOS_INC, n.tipo || 'Sanitaria')}</select></label>
      <label class="campo"><span>Subtipo</span><input name="subtipo" maxlength="60" list="lista-subtipos" placeholder="Elige o escribe" /></label>
    </div>
    <datalist id="lista-subtipos">${opciones(SUBTIPOS[n.tipo || 'Sanitaria'])}</datalist>
    <fieldset class="segmentado"><legend>Prioridad</legend>
      ${[[1, 'Alta'], [2, 'Media'], [3, 'Baja']].map(([v, t]) => `<label class="seg p${v}"><input type="radio" name="prioridad" value="${v}"${(n.prioridad || 2) === v ? ' checked' : ''} /><span>${v} · ${t}</span></label>`).join('')}
    </fieldset>
    <div class="alta__fila">
      <label class="campo"><span>Origen</span><select name="origen">${opciones(L_ORIGEN, 'Llamada')}</select></label>
      <label class="campo"><span>Afectados</span><input name="afectados" type="number" min="0" max="9999" inputmode="numeric" /></label>
    </div>
    <label class="campo ancho"><span>Comunicante</span><input name="comunicante" maxlength="80" placeholder="Quién avisa: indicativo, organismo o contacto" /></label>
    <label class="campo ancho"><span>Descripción</span><textarea name="descripcion" maxlength="500" rows="2" placeholder="Qué ocurre. Sin nombres ni datos de salud de personas."></textarea></label>
    <div class="alta__acciones">
      <button class="btn btn--peq" type="button" data-marcar-nueva aria-pressed="${E.modo?.tipo === 'nueva'}">${n.lat != null ? 'Ubicación marcada ✓' : 'Marcar en el mapa'}</button>
      <button class="btn btn--prim" type="submit">Crear incidencia</button>
    </div>
  </form>`;
}

function regionCola() {
  const lista = incActivas();
  if (!lista.length) return '<p class="vacio">Sin incidencias activas.</p>';
  const pend = lista.filter(pendiente), curso = lista.filter((i) => !pendiente(i));
  const item = (i) => {
    const as = asigActivas(i.id);
    return `<li><button class="inc${E.sel === i.id ? ' inc--sel' : ''}${pendiente(i) ? ' inc--pend' : ''}" type="button" data-sel="${i.id}" aria-pressed="${E.sel === i.id}">
      <span class="lin">${prio(i.prioridad)}<strong class="crece">${esc(i.tipo)}${i.subtipo ? ` · ${esc(i.subtipo)}` : ''}</strong>${crono(i.hora, pendiente(i) ? (i.prioridad === 1 ? 60 : 180) : null)}</span>
      <span class="lin"><span class="tenue">${codInc(i)}</span><span class="crece">${esc(i.lugar)}</span></span>
      <span class="lin chips">${as.length ? as.map((a) => { const r = porId('recursos', a.recurso_id); return r ? `<span class="chip e-${cls(r.estado)}">${esc(r.indicativo)} · ${esc(r.estado)}</span>` : ''; }).join('') : '<span class="chip chip--alerta">Sin recurso</span>'}${i.lat == null ? '<span class="chip">Sin ubicar</span>' : ''}</span>
    </button></li>`;
  };
  return `${pend.length ? `<h3 class="cola__titulo cola__titulo--alerta">Pendientes de recurso <span class="tabular">${pend.length}</span></h3><ul class="cola">${pend.map(item).join('')}</ul>` : ''}
    ${curso.length ? `<h3 class="cola__titulo">En curso <span class="tabular">${curso.length}</span></h3><ul class="cola">${curso.map(item).join('')}</ul>` : ''}`;
}

function regionFranja() {
  const r = E.d.recursos, a = E.d.asistencias;
  const pend = E.d.incidencias.filter(pendiente).length, curso = E.d.incidencias.filter((i) => i.estado !== 'Cerrada' && !pendiente(i)).length;
  const resp = E.d.incidencias.map(tRespuesta).filter((x) => x != null);
  const media = resp.length ? resp.reduce((s, x) => s + x, 0) / resp.length : null;
  return `<div class="franja__dato${pend ? ' franja__dato--alerta' : ''}"><b class="tabular">${pend}</b><span>Pendientes</span></div>
    <div class="franja__dato"><b class="tabular">${curso}</b><span>En curso</span></div>
    <div class="franja__dato"><b class="tabular">${r.filter((x) => x.estado === 'Disponible').length}<small> / ${r.length}</small></b><span>Recursos disponibles</span></div>
    <div class="franja__dato"><b class="tabular">${dur(media)}</b><span>Llegada media</span></div>
    <div class="franja__triaje" title="Víctimas por color de triaje">${L_COLORES.map((c) => `<span class="t-${c}"><b class="tabular">${a.filter((x) => x.color === c).length}</b> ${c}</span>`).join('')}</div>`;
}

function regionDetalle() {
  const i = E.sel && porId('incidencias', E.sel);
  if (!i) return '';
  const asigs = E.d.asignaciones.filter((a) => a.incidencia_id === i.id).sort((x, y) => x.activado.localeCompare(y.activado));
  const libres = E.d.recursos.filter((r) => r.estado === 'Disponible' || r.estado === 'Regreso')
    .map((r) => ({ r, k: km(r, i) })).sort((x, y) => (x.k ?? 1e9) - (y.k ?? 1e9));
  const victimas = E.d.asistencias.filter((a) => a.incidencia_id === i.id);
  const msjs = E.d.mensajes.filter((m) => m.incidencia_id === i.id).slice(0, 6);
  const abierta = i.estado !== 'Cerrada';
  return `<aside class="detalle" aria-label="Detalle de ${codInc(i)}">
    <div class="detalle__cab">
      <div>${prio(i.prioridad)} <strong>${codInc(i)}</strong> ${est(i.estado)}</div>
      <button class="btn btn--peq" type="button" data-cerrar-detalle aria-label="Cerrar detalle">✕</button>
    </div>
    <div class="detalle__cuerpo">
      <h3>${esc(i.tipo)}${i.subtipo ? ` · ${esc(i.subtipo)}` : ''}</h3>
      <p class="detalle__lugar">${esc(i.lugar)}</p>
      <dl class="datos">
        <div><dt>Alta</dt><dd class="tabular">${hora(i.hora)} · ${crono(i.hora)}</dd></div>
        <div><dt>Origen</dt><dd>${esc(i.origen || '—')}</dd></div>
        ${i.comunicante ? `<div><dt>Comunicante</dt><dd>${esc(i.comunicante)}</dd></div>` : ''}
        ${i.afectados != null ? `<div><dt>Afectados</dt><dd class="tabular">${esc(i.afectados)}</dd></div>` : ''}
        ${i.sector ? `<div><dt>Sector</dt><dd>${esc(i.sector)}</dd></div>` : ''}
        <div><dt>Llegada</dt><dd class="tabular">${dur(tRespuesta(i))}</dd></div>
      </dl>
      ${i.descripcion ? `<p class="detalle__desc">${esc(i.descripcion)}</p>` : ''}
      ${puedeEditar() ? `<div class="lin">
        <label class="campo"><span>Prioridad</span><select class="mini" data-cambiar="incidencias:${i.id}:prioridad">${opciones([[1, '1 · Alta'], [2, '2 · Media'], [3, '3 · Baja']], i.prioridad)}</select></label>
        <label class="campo"><span>Sector</span><input class="mini" data-cambiar="incidencias:${i.id}:sector" value="${esc(i.sector || '')}" maxlength="60" list="lista-sectores" /></label>
        <button class="btn btn--peq" type="button" data-situar="incidencias:${i.id}">${i.lat == null ? 'Ubicar en el mapa' : 'Mover en el mapa'}</button>
      </div>` : ''}

      <h4>Recursos asignados</h4>
      ${asigs.length ? `<div class="tabla-env"><table class="tabla-tiempos"><thead><tr><th>Recurso</th><th>Activ.</th><th>Camino</th><th>Lugar</th><th>Trasl.</th><th>Hosp.</th><th>Fin</th></tr></thead><tbody>
        ${asigs.map((a) => { const r = porId('recursos', a.recurso_id); return `<tr${a.activo ? '' : ' class="tenue-fila"'}><td><strong>${esc(r?.indicativo || '?')}</strong>${a.activo && r ? `<br>${puedeEditar() ? `<select class="mini" data-cambiar="recursos:${r.id}:estado" aria-label="Estado de ${esc(r.indicativo)}">${opciones(L_EST_REC, r.estado)}</select>` : est(r.estado)}` : ''}</td>
          ${['activado', 'en_camino', 'en_lugar', 'traslado', 'en_hospital', 'fin'].map((c) => `<td class="tabular">${hora(a[c])}</td>`).join('')}</tr>`; }).join('')}
      </tbody></table></div>` : '<p class="tenue">Ningún recurso asignado.</p>'}

      ${abierta && puedeEditar() ? `<h4>Asignar recurso</h4>
      ${libres.length ? `<ul class="libres">${libres.slice(0, 8).map(({ r, k }) => `<li><span class="crece"><strong>${esc(r.indicativo)}</strong> <span class="tenue">${esc(r.tipo)}${k != null ? ` · ${fmtKm(k)}` : ''}</span></span>${gps(r)}<button class="btn btn--peq btn--prim" type="button" data-asignar="${i.id}:${r.id}">Asignar</button></li>`).join('')}</ul>` : '<p class="tenue">No hay recursos disponibles.</p>'}` : ''}

      <h4>Víctimas <span class="tenue">${victimas.length}</span></h4>
      ${victimas.length ? `<p class="lin chips">${victimas.map((v) => `<span class="chip t-${esc(v.color)}">${esc(v.tarjeta)} · ${esc(v.destino)}</span>`).join('')}</p>` : '<p class="tenue">Sin víctimas registradas.</p>'}

      <h4>Mensajes</h4>
      ${msjs.length ? `<ul class="mensajes-mini">${msjs.map((m) => `<li><span class="tabular tenue">${hora(m.hora)}</span> <strong>${esc(m.de)} → ${esc(m.para)}</strong> ${esc(m.texto)}</li>`).join('')}</ul>` : ''}
      ${puedeEditar() ? `<form class="nota" data-form="mensajes" data-extra='${esc(JSON.stringify({ incidencia_id: i.id, de: 'Sala' }))}'>
        <input name="para" maxlength="40" placeholder="Para" aria-label="Destinatario del mensaje" required />
        <input name="texto" maxlength="500" placeholder="Mensaje o nota para el registro" aria-label="Texto del mensaje" required />
        <button class="btn btn--peq" type="submit">Anotar</button>
      </form>` : ''}

      ${puedeEditar() ? `<div class="detalle__pie">${abierta
        ? `<button class="btn" type="button" data-cerrar-inc="${i.id}">Cerrar incidencia</button>`
        : `<button class="btn" type="button" data-reabrir-inc="${i.id}">Reabrir</button>`}</div>` : ''}
    </div>
  </aside>`;
}

function regionTablero() {
  const f = E.filtroRec;
  const lista = E.d.recursos.filter((r) => f === 'todos' || (f === 'libres' && r.estado === 'Disponible') || (f === 'ocupados' && ocupado(r)) || (f === 'fuera' && r.estado === 'Fuera de servicio'))
    .sort((a, b) => L_EST_REC.indexOf(a.estado) - L_EST_REC.indexOf(b.estado) || a.indicativo.localeCompare(b.indicativo, 'es', { numeric: true }));
  const n = (fx) => E.d.recursos.filter(fx).length;
  return `<div class="tablero__cab"><h2>Recursos</h2>
    <div class="lin" role="group" aria-label="Filtrar recursos">${[['todos', 'Todos', n(() => true)], ['libres', 'Libres', n((r) => r.estado === 'Disponible')], ['ocupados', 'Ocupados', n(ocupado)], ['fuera', 'Fuera', n((r) => r.estado === 'Fuera de servicio')]]
      .map(([v, t, c]) => `<button class="btn btn--peq" type="button" data-filtro-rec="${v}" aria-pressed="${f === v}">${t} <span class="tabular tenue">${c}</span></button>`).join('')}</div></div>
    ${lista.length ? `<ul class="tablero">${lista.map((r) => {
      const a = asigDeRecurso(r.id); const i = a && porId('incidencias', a.incidencia_id);
      return `<li class="rec e-borde-${cls(r.estado)}">
        <div class="lin"><button class="rec__nombre" type="button" data-ir="recursos:${r.id}" title="Ver en el mapa">${esc(r.indicativo)}</button><span class="tenue crece">${esc(r.tipo)}${r.sector ? ` · ${esc(r.sector)}` : ''}</span>${crono(r.estado_desde)}</div>
        <div class="lin">${puedeEditar() ? `<select class="mini rec__estado e-${cls(r.estado)}" data-cambiar="recursos:${r.id}:estado" aria-label="Estado de ${esc(r.indicativo)}">${opciones(L_EST_REC, r.estado)}</select>` : est(r.estado)}${gps(r)}</div>
        ${i ? `<button class="rec__inc" type="button" data-sel="${i.id}">${prio(i.prioridad)} ${codInc(i)} · ${esc(i.lugar)}</button>` : ''}
      </li>`; }).join('')}</ul>` : '<p class="vacio">Sin recursos en este filtro.</p>'}`;
}

// ================================================================ MAPA · SITAC
function vistaMapa() {
  if (!E.disp) return sinDisp();
  return `
  <div class="ops">
    <section class="mapa-zona" aria-label="Mapa de situación táctica">
      <div id="mapa" role="application" aria-label="Mapa SITAC"></div>
      ${herramientasMapa(true)}
      <div id="dibujo"></div>
    </section>
    <aside class="ops__lado" aria-labelledby="titulo-sitac"><h2 class="oculto" id="titulo-sitac">Elementos del SITAC</h2><div class="ops__lado-cont" data-region="lado">${regionLadoMapa()}</div></aside>
  </div>`;
}
function herramientasMapa(dibujo) {
  return `<div class="herramientas">
    <div class="grupo-h" role="group" aria-label="Capas">
      ${['recursos', 'incidencias', 'sitac'].map((c) => `<button class="btn btn--peq" type="button" data-capa="${c}" aria-pressed="${E.visibles[c]}">${{ recursos: 'Recursos', incidencias: 'Incidencias', sitac: 'SITAC' }[c]}</button>`).join('')}
    </div>
    ${dibujo && puedeEditar() ? `<div class="grupo-h" role="group" aria-label="Dibujar en el SITAC">
      <button class="btn btn--peq" type="button" data-dibujar="Punto">+ Símbolo</button>
      <button class="btn btn--peq" type="button" data-dibujar="Zona">+ Zona o sector</button>
      <button class="btn btn--peq" type="button" data-dibujar="Línea">+ Línea</button>
    </div>` : ''}
    <div class="grupo-h"><button class="btn btn--peq" type="button" id="encuadrar">Encuadrar</button></div>
  </div>`;
}
function regionLadoMapa() {
  const grupos = {};
  for (const s of E.d.sitac) (grupos[s.simbolo] ||= []).push(s);
  return `<div class="caja"><div class="caja__cab"><h3>Elementos del SITAC</h3><span class="tenue">${E.d.sitac.filter((s) => s.visible).length} en el mapa</span></div>
    ${E.d.sitac.length ? `<ul class="lista">${E.d.sitac.map((s) => `<li><div class="lin"><span class="sim" style="--c:${COLOR_ZONA[s.simbolo] || '#FF6B00'}">${esc(ABREV[s.simbolo] || (s.geometria.type === 'Polygon' ? '▢' : '—'))}</span>
      <span class="crece"><strong>${esc(s.nombre || s.simbolo)}</strong> <span class="tenue">${esc(s.simbolo)}</span></span>
      ${puedeEditar() ? `<button class="btn btn--peq" type="button" data-visible-sitac="${s.id}:${s.visible ? 0 : 1}">${s.visible ? 'Retirar' : 'Mostrar'}</button>` : ''}</div></li>`).join('')}</ul>` : '<p class="vacio">Dibuja sectores, zonas y puntos clave con las herramientas del mapa.</p>'}
  </div>
  <div class="caja"><div class="caja__cab"><h3>Leyenda de recursos</h3></div><div class="caja__cuerpo leyenda">${L_EST_REC.map((e) => `<span class="mk mk--rec mk--estatico" data-estado="${esc(e)}">${esc(e)}</span>`).join('')}</div></div>`;
}

function montarMapa() {
  desmontarMapa();
  const el = document.getElementById('mapa'); if (!el || !window.L) return;
  const v = vistaActual();
  E.mapa = L.map(el, { zoomControl: true, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(E.mapa);
  E.capas = { sitac: L.layerGroup(), lineas: L.layerGroup(), incidencias: L.layerGroup(), recursos: L.layerGroup(), temp: L.layerGroup().addTo(E.mapa) };
  for (const c of ['sitac', 'incidencias', 'recursos']) if (E.visibles[c]) E.capas[c].addTo(E.mapa);
  E.capas.lineas.addTo(E.mapa);
  const vm = E.vistaMapa[v];
  if (vm) E.mapa.setView(vm.c, vm.z); else encuadrar();
  E.mapa.on('moveend', () => { E.vistaMapa[v] = { c: E.mapa.getCenter(), z: E.mapa.getZoom() }; });
  E.mapa.on('click', clicMapa);
  E.mapa.on('dblclick', (ev) => { if (E.modo?.tipo === 'dibujo' && E.modo.clase !== 'Punto') { L.DomEvent.stop(ev); terminarDibujo(); } });
  actualizarMapa();
  if (E.modo) aplicarModo();
}
function desmontarMapa() { if (E.mapa) { E.mapa.remove(); E.mapa = null; } }
function encuadrar() {
  if (!E.mapa) return;
  const pts = [...E.d.recursos, ...E.d.incidencias.filter((i) => i.estado !== 'Cerrada')].filter((x) => x.lat != null).map((x) => [x.lat, x.lng]);
  E.d.sitac.filter((s) => s.visible).forEach((s) => { const b = L.geoJSON(s.geometria).getBounds(); if (b.isValid()) pts.push(b.getSouthWest(), b.getNorthEast()); });
  if (pts.length) E.mapa.fitBounds(L.latLngBounds(pts).pad(0.12), { maxZoom: 17 }); else E.mapa.setView([40.2, -3.7], 6);
}
const icono = (html) => L.divIcon({ className: '', html, iconSize: null });
// Mientras se sitúa o se dibuja, un clic sobre cualquier elemento del mapa cuenta como posición
const capturar = (capa) => capa.on('click', (ev) => { if (E.modo) { L.DomEvent.stop(ev); E.mapa.closePopup(); clicMapa(ev); } });
function actualizarMapa() {
  if (!E.mapa) return;
  Object.entries(E.capas).forEach(([k, g]) => k !== 'temp' && g.clearLayers());
  for (const s of E.d.sitac.filter((x) => x.visible)) {
    const pop = `<strong>${esc(s.nombre || s.simbolo)}</strong><br><span class="tenue">${esc(s.simbolo)}</span>${puedeEditar() ? `<br><button class="btn btn--peq" data-visible-sitac="${s.id}:0" type="button" style="margin-top:6px">Retirar del mapa</button>` : ''}`;
    if (s.geometria.type === 'Point') {
      const [lng, lat] = s.geometria.coordinates;
      capturar(L.marker([lat, lng], { icon: icono(`<span class="mk mk--sit" data-s="${esc(s.simbolo)}" title="${esc(s.nombre || s.simbolo)}">${esc(ABREV[s.simbolo] || '•')}</span>`), keyboard: true, title: s.nombre || s.simbolo }).bindPopup(pop)).addTo(E.capas.sitac);
    } else {
      const color = COLOR_ZONA[s.simbolo] || '#FF6B00';
      const capa = L.geoJSON(s.geometria, { style: { color, weight: s.geometria.type === 'LineString' ? 4 : 2, dashArray: ['Perímetro', 'Sector'].includes(s.simbolo) ? '8 6' : null, fillColor: color, fillOpacity: ['Perímetro', 'Sector'].includes(s.simbolo) ? 0.04 : 0.2 } }).bindPopup(pop);
      capa.eachLayer(capturar); capa.addTo(E.capas.sitac);
      if (s.simbolo === 'Sector' && s.nombre) { const c = capa.getBounds().getCenter(); L.marker(c, { icon: icono(`<span class="mk mk--sector">${esc(s.nombre)}</span>`), interactive: false }).addTo(E.capas.sitac); }
    }
  }
  for (const i of E.d.incidencias.filter((x) => x.lat != null && x.estado !== 'Cerrada')) {
    const m = L.marker([i.lat, i.lng], { icon: icono(`<span class="mk mk--inc p${i.prioridad}${E.sel === i.id ? ' mk--sel' : ''}${pendiente(i) ? ' mk--pend' : ''}"><span>${i.prioridad}</span></span>`), title: `${codInc(i)} · ${i.tipo} · ${i.lugar}`, zIndexOffset: 500 });
    capturar(m); m.on('click', () => { if (!E.modo) seleccionar(i.id); });
    m.bindTooltip(`${codInc(i)} · ${esc(i.tipo)}`, { direction: 'top', offset: [0, -14] }).addTo(E.capas.incidencias);
    // Líneas de asignación: recurso → incidencia
    for (const a of asigActivas(i.id)) { const r = porId('recursos', a.recurso_id); if (r?.lat != null) L.polyline([[r.lat, r.lng], [i.lat, i.lng]], { color: '#8DB2FF', weight: 2, dashArray: '4 6', opacity: 0.8, interactive: false }).addTo(E.capas.lineas); }
  }
  for (const r of E.d.recursos.filter((x) => x.lat != null)) {
    const a = asigDeRecurso(r.id); const i = a && porId('incidencias', a.incidencia_id);
    capturar(L.marker([r.lat, r.lng], { icon: icono(`<span class="mk mk--rec" data-estado="${esc(r.estado)}">${esc(r.indicativo)}</span>`), title: `${r.indicativo} · ${r.estado}`, zIndexOffset: 1000 }))
      .bindPopup(`<strong>${esc(r.indicativo)}</strong> · ${esc(r.tipo)}<br>${est(r.estado)} ${gps(r)}${i ? `<br>${codInc(i)} · ${esc(i.lugar)}` : ''}${r.dotacion ? `<br><span class="tenue">${esc(r.dotacion)}</span>` : ''}${r.canal ? `<br><span class="tenue">Canal: ${esc(r.canal)}</span>` : ''}`)
      .addTo(E.capas.recursos);
  }
}
function seleccionar(id) {
  if (vistaActual() !== 'sala') { E.sel = id; location.hash = '#sala'; return; }
  E.sel = E.sel === id ? null : id;
  pintar(true);
  const i = E.sel && porId('incidencias', E.sel);
  if (i?.lat != null && E.mapa) E.mapa.panTo([i.lat, i.lng]);
}

// Modos: situar un recurso o incidencia, marcar la nueva incidencia, o dibujar en el SITAC
function aplicarModo() {
  const panel = document.getElementById('dibujo');
  if (!panel) return;
  E.mapa?.getContainer().classList.toggle('mapa-situando', !!E.modo);
  E.capas?.temp.clearLayers();
  document.querySelectorAll('[data-dibujar]').forEach((b) => b.setAttribute('aria-pressed', String(E.modo?.tipo === 'dibujo' && E.modo.clase === b.dataset.dibujar)));
  document.querySelector('[data-marcar-nueva]')?.setAttribute('aria-pressed', String(E.modo?.tipo === 'nueva'));
  if (E.nueva?.lat != null && E.capas) L.circleMarker([E.nueva.lat, E.nueva.lng], { radius: 9, color: '#FF6B00', weight: 3 }).addTo(E.capas.temp);
  if (!E.modo) { panel.innerHTML = ''; return; }
  if (E.modo.tipo === 'situar' || E.modo.tipo === 'nueva') {
    const x = E.modo.tipo === 'situar' ? porId(E.modo.tabla, E.modo.id) : null;
    const que = E.modo.tipo === 'nueva' ? 'la nueva incidencia' : esc(x?.indicativo || (x ? `${codInc(x)} · ${x.lugar}` : ''));
    panel.innerHTML = `<div class="dibujo-panel" role="dialog" aria-label="Situar en el mapa"><p>Haz clic en el mapa para situar <strong>${que}</strong>.</p><div class="lin"><button class="btn btn--peq" type="button" data-cancelar-modo>Cancelar</button></div></div>`;
    return;
  }
  const m = E.modo;
  const pts = m.puntos;
  if (pts.length) {
    if (m.clase === 'Punto') L.circleMarker(pts[0], { radius: 7, color: '#FF6B00' }).addTo(E.capas.temp);
    else if (m.clase === 'Zona' && pts.length > 2) L.polygon(pts, { color: COLOR_ZONA[m.simbolo] || '#FF6B00', weight: 2, fillOpacity: 0.15 }).addTo(E.capas.temp);
    else L.polyline(pts, { color: COLOR_ZONA[m.simbolo] || '#FF6B00', weight: 3 }).addTo(E.capas.temp);
    pts.forEach((p) => L.circleMarker(p, { radius: 3, color: '#fff' }).addTo(E.capas.temp));
  }
  const listo = m.clase === 'Punto' ? pts.length === 1 : m.clase === 'Zona' ? pts.length >= 3 : pts.length >= 2;
  const ayuda = m.clase === 'Punto' ? 'Haz clic en el mapa donde va el símbolo.' : `Haz clic para añadir vértices (${pts.length}). Doble clic o «Guardar» para terminar.`;
  panel.innerHTML = `<form class="dibujo-panel" id="f-dibujo" aria-label="Nuevo elemento del SITAC">
    <p>${ayuda}</p>
    <label class="campo"><span>Tipo</span><select name="simbolo">${opciones(SIMBOLOS[m.clase], m.simbolo)}</select></label>
    <label class="campo"><span>Nombre${m.simbolo === 'Sector' ? ' del sector' : ''}</span><input name="nombre" maxlength="80" value="${esc(m.nombre || '')}" placeholder="${m.simbolo === 'Sector' ? 'Sector A' : 'Ej.: PMA Plaza de Armas'}" /></label>
    <div class="lin"><button class="btn btn--prim btn--peq" type="submit"${listo ? '' : ' disabled'}>Guardar</button>
      ${m.clase !== 'Punto' ? `<button class="btn btn--peq" type="button" data-deshacer${pts.length ? '' : ' disabled'}>Deshacer vértice</button>` : ''}
      <button class="btn btn--peq" type="button" data-cancelar-modo>Cancelar</button></div>
  </form>`;
  const f = document.getElementById('f-dibujo');
  f.simbolo.addEventListener('change', () => { m.simbolo = f.simbolo.value; aplicarModo(); });
  f.nombre.addEventListener('input', () => { m.nombre = f.nombre.value; });
  f.addEventListener('submit', (ev) => { ev.preventDefault(); terminarDibujo(); });
}
async function clicMapa(ev) {
  if (!E.modo) return;
  const { lat, lng } = ev.latlng;
  if (E.modo.tipo === 'nueva') {
    E.nueva = { ...(E.nueva || {}), lat: +lat.toFixed(6), lng: +lng.toFixed(6) }; E.modo = null; aplicarModo();
    const b = document.querySelector('[data-marcar-nueva]'); if (b) b.textContent = 'Ubicación marcada ✓';
    document.querySelector('#f-nueva [name=lugar]')?.focus();
    return;
  }
  if (E.modo.tipo === 'situar') {
    const { tabla, id } = E.modo; E.modo = null; aplicarModo();
    if (await intenta(() => E.motor.cambiar(tabla, id, { lat: +lat.toFixed(6), lng: +lng.toFixed(6) }), 'Posición guardada')) await recargarTras(tabla);
    return;
  }
  if (E.modo.clase === 'Punto') E.modo.puntos = [[lat, lng]]; else E.modo.puntos.push([lat, lng]);
  aplicarModo();
}
async function terminarDibujo() {
  const m = E.modo; if (!m) return;
  const p = m.puntos.map(([la, ln]) => [+ln.toFixed(6), +la.toFixed(6)]);
  let geometria;
  if (m.clase === 'Punto') { if (p.length !== 1) return; geometria = { type: 'Point', coordinates: p[0] }; }
  else if (m.clase === 'Zona') { if (p.length < 3) return; geometria = { type: 'Polygon', coordinates: [[...p, p[0]]] }; }
  else { if (p.length < 2) return; geometria = { type: 'LineString', coordinates: p }; }
  const clase = m.clase === 'Punto' && m.simbolo === 'PMA' ? 'PMA' : m.clase;
  const r = await intenta(() => E.motor.crear('sitac', { dispositivo_id: E.disp, clase, simbolo: m.simbolo, nombre: (m.nombre || '').trim() || null, geometria, visible: true }), 'Añadido al SITAC');
  if (r) { E.modo = null; aplicarModo(); await recargarTras('sitac'); }
}

// ================================================================ CECOP
function vistaCecop() {
  const dsp = dispActual(); if (!dsp) return sinDisp();
  return `<div class="vista">
    <div class="cabeza"><h2>CECOP · Centro de coordinación operativa</h2><a class="btn btn--peq" href="#informe">Informe del dispositivo</a></div>
    <div class="caja" data-region="situacion">${regionSituacion(dsp)}</div>
    <div class="kpis kpis--4" data-region="kpis-cecop">${regionKpisCecop()}</div>
    <div class="dos">
      <div class="caja"><div class="caja__cab"><h3>Organismos</h3></div>
        ${puedeEditar() ? `<form class="caja__cuerpo form" data-form="organismos">
          <label class="campo"><span>Organismo</span><input name="nombre" required maxlength="80" placeholder="Bomberos, Policía Local…" /></label>
          <label class="campo"><span>Tipo</span><select name="tipo">${opciones(L_TIPOS_ORG, 'Sanitario')}</select></label>
          <label class="campo"><span>Enlace</span><input name="enlace" maxlength="80" placeholder="Persona o cargo de enlace" /></label>
          <label class="campo"><span>Contacto</span><input name="contacto" maxlength="60" placeholder="Indicativo o teléfono" /></label>
          <div class="acciones"><button class="btn btn--prim" type="submit">Alertar organismo</button></div>
        </form>` : ''}
        <div class="tabla-env" data-region="organismos">${regionOrganismos()}</div>
      </div>
      <div class="caja"><div class="caja__cab"><h3>Diario de operaciones</h3><span class="tenue">Situaciones, decisiones y órdenes</span></div>
        ${puedeEditar() ? `<form class="caja__cuerpo form" data-form="diario">
          <label class="campo"><span>Clase</span><select name="clase">${opciones(L_CLASE_DIARIO, 'Información')}</select></label>
          <label class="campo"><span>De</span><input name="origen" maxlength="80" placeholder="Quién" /></label>
          <label class="campo"><span>Para</span><input name="destino" maxlength="80" placeholder="A quién (opcional)" /></label>
          <label class="campo ancho"><span>Texto</span><textarea name="texto" required maxlength="1000" rows="2"></textarea></label>
          <div class="acciones"><button class="btn btn--prim" type="submit">Anotar en el diario</button></div>
        </form>` : ''}
        <div data-region="diario">${regionDiario()}</div>
      </div>
    </div>
    <div class="caja"><div class="caja__cab"><h3>Comunicados</h3><span class="tenue">A organismos, población y prensa</span></div>
      ${puedeEditar() ? `<form class="caja__cuerpo form" data-form="comunicados">
        <label class="campo"><span>Tipo</span><select name="tipo">${opciones(L_TIPOS_COM, 'Organismos')}</select></label>
        <label class="campo"><span>Destinatarios</span><input name="destinatarios" maxlength="200" placeholder="A quién va dirigido" /></label>
        <label class="campo ancho"><span>Asunto</span><input name="asunto" required minlength="3" maxlength="120" /></label>
        <label class="campo ancho"><span>Texto</span><textarea name="texto" required minlength="3" maxlength="4000" rows="3"></textarea></label>
        <div class="acciones"><button class="btn btn--prim" type="submit">Guardar borrador</button></div>
      </form>` : ''}
      <div data-region="comunicados">${regionComunicados()}</div>
    </div>
  </div>`;
}
function regionSituacion(dsp) {
  const n = dsp.nivel ?? 0;
  return `<div class="caja__cuerpo situacion">
    <div class="situacion__nivel">
      <span class="tenue">Situación operativa</span>
      <div class="niveles" role="group" aria-label="Situación operativa">${NIVELES.map(([v, t, d]) => `<button class="nivel n${v}" type="button" data-nivel="${v}" aria-pressed="${n === v}" title="${esc(d)}"${dis(!esCoord())}>${esc(t)}</button>`).join('')}</div>
      <p class="tenue">${esc(NIVELES[n][2])} La definición exacta de cada situación es la del plan aplicable.</p>
    </div>
    <dl class="datos datos--fila">
      <div><dt>Tipo</dt><dd>${esCoord() ? `<select class="mini" data-cambiar-disp="tipo" aria-label="Tipo de dispositivo">${opciones(L_TIPO_DISP, dsp.tipo)}</select>` : esc(dsp.tipo)}</dd></div>
      <div><dt>Plan activado</dt><dd>${esCoord() ? `<input class="mini" data-cambiar-disp="plan" aria-label="Plan activado" value="${esc(dsp.plan || '')}" maxlength="160" placeholder="Plan de emergencia aplicable" />` : esc(dsp.plan || '—')}</dd></div>
      <div><dt>Dirección</dt><dd>${esCoord() ? `<input class="mini" data-cambiar-disp="director" aria-label="Dirección" value="${esc(dsp.director || '')}" maxlength="80" placeholder="Quién dirige" />` : esc(dsp.director || '—')}</dd></div>
      <div><dt>Inicio</dt><dd class="tabular">${fecha(dsp.inicio)} ${hora(dsp.inicio)} · ${crono(dsp.inicio)}</dd></div>
    </dl>
    <label class="campo"><span>Objetivos y prioridades</span>${esCoord() ? `<textarea class="mini" data-cambiar-disp="objetivos" maxlength="1000" rows="2">${esc(dsp.objetivos || '')}</textarea>` : `<p>${esc(dsp.objetivos || '—')}</p>`}</label>
  </div>`;
}
function regionKpisCecop() {
  const a = E.d.asistencias, r = E.d.recursos;
  return `<div class="kpi"><b class="tabular">${E.d.incidencias.filter((i) => i.estado !== 'Cerrada').length}</b><span>Incidencias activas</span></div>
    <div class="kpi"><b class="tabular">${r.filter(ocupado).length}<small class="tenue"> / ${r.length}</small></b><span>Recursos movilizados</span></div>
    <div class="kpi"><b class="tabular">${a.length}</b><span>Víctimas · ${L_COLORES.map((c) => `${a.filter((x) => x.color === c).length} ${c.toLowerCase()}`).join(', ')}</span></div>
    <div class="kpi"><b class="tabular">${E.d.organismos.filter((o) => o.estado === 'En zona').length}<small class="tenue"> / ${E.d.organismos.length}</small></b><span>Organismos en zona</span></div>`;
}
function regionOrganismos() {
  if (!E.d.organismos.length) return '<p class="vacio">Ningún organismo alertado.</p>';
  return `<table><thead><tr><th>Organismo</th><th>Estado</th><th>Enlace</th><th>CECOP</th><th>PMA</th><th>Alerta</th></tr></thead><tbody>
  ${E.d.organismos.map((o) => `<tr><td><strong>${esc(o.nombre)}</strong><br><span class="tenue">${esc(o.tipo)}${o.contacto ? ` · ${esc(o.contacto)}` : ''}</span></td>
    <td><select class="mini" data-cambiar="organismos:${o.id}:estado" aria-label="Estado de ${esc(o.nombre)}"${dis()}>${opciones(L_EST_ORG, o.estado)}</select></td>
    <td>${esc(o.enlace || '—')}</td>
    <td><input type="checkbox" data-marcar="organismos:${o.id}:en_cecop" aria-label="${esc(o.nombre)} presente en el CECOP"${o.en_cecop ? ' checked' : ''}${dis()} /></td>
    <td><input type="checkbox" data-marcar="organismos:${o.id}:en_pma" aria-label="${esc(o.nombre)} presente en el PMA"${o.en_pma ? ' checked' : ''}${dis()} /></td>
    <td class="tabular tenue">${hora(o.hora)}</td></tr>`).join('')}</tbody></table>`;
}
function regionDiario() {
  if (!E.d.diario.length) return '<p class="vacio">Sin anotaciones.</p>';
  return `<ul class="lista crono-lista">${E.d.diario.map((x) => `<li><div class="lin"><span class="tabular tenue">${hora(x.hora)}</span><span class="clase c-${cls(x.clase)}">${esc(x.clase)}</span>
    <span class="tenue crece">${esc(x.origen || '')}${x.destino ? ` → ${esc(x.destino)}` : ''}</span></div><p>${esc(x.texto)}</p></li>`).join('')}</ul>`;
}
function regionComunicados() {
  if (!E.d.comunicados.length) return '<p class="vacio">Sin comunicados.</p>';
  return `<ul class="lista">${E.d.comunicados.map((c) => `<li><div class="lin"><span class="tabular tenue">${hora(c.hora)}</span><span class="clase">${esc(c.tipo)}</span><strong class="crece">${esc(c.asunto)}</strong>
    ${c.estado === 'Emitido' ? `<span class="estado e-Emitido">Emitido ${hora(c.emitido)}</span>` : `<span class="estado e-Borrador">Borrador</span>${puedeEditar() ? `<button class="btn btn--peq btn--prim" type="button" data-emitir="${c.id}">Marcar como emitido</button>` : ''}`}
    <button class="btn btn--peq" type="button" data-copiar="${c.id}">Copiar texto</button></div>
    ${c.destinatarios ? `<span class="tenue">Para: ${esc(c.destinatarios)}</span>` : ''}<p class="comunicado">${esc(c.texto)}</p></li>`).join('')}</ul>`;
}

// ================================================================ PMA
function sectores() {
  const nombres = new Set([...E.d.sitac.filter((s) => s.simbolo === 'Sector' && s.nombre).map((s) => s.nombre), ...E.d.recursos.map((r) => r.sector), ...E.d.puestos.map((p) => p.sector), ...E.d.asistencias.map((a) => a.sector), ...E.d.incidencias.map((i) => i.sector)].filter(Boolean));
  return [...nombres].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
}
function vistaPma() {
  if (!E.disp) return sinDisp();
  return `<div class="vista">
    <div class="cabeza"><h2>PMA · Puesto de mando avanzado</h2><span class="tenue">Mando, sectores, triaje y evacuación</span></div>
    <datalist id="lista-sectores">${opciones(sectores())}</datalist>
    <div class="caja"><div class="caja__cab"><h3>Organigrama de mando</h3></div>
      ${puedeEditar() ? `<form class="caja__cuerpo form" data-form="puestos">
        <label class="campo"><span>Ámbito</span><select name="ambito">${opciones(L_AMBITOS, 'PMA')}</select></label>
        <label class="campo"><span>Función</span><input name="funcion" required maxlength="60" list="lista-funciones" placeholder="Jefe sanitario" /></label>
        <label class="campo"><span>Titular</span><input name="titular" maxlength="80" placeholder="Indicativo o cargo" /></label>
        <label class="campo"><span>Organismo</span><input name="organismo" maxlength="80" /></label>
        <label class="campo"><span>Canal</span><input name="canal" maxlength="40" list="lista-canales" /></label>
        <label class="campo"><span>Sector</span><input name="sector" maxlength="60" list="lista-sectores" /></label>
        <div class="acciones"><button class="btn btn--prim" type="submit">Añadir puesto</button></div>
      </form><datalist id="lista-funciones">${opciones(L_FUNCIONES)}</datalist><datalist id="lista-canales">${opciones(E.d.canales.map((c) => c.nombre))}</datalist>` : ''}
      <div class="organigrama" data-region="organigrama">${regionOrganigrama()}</div>
    </div>
    <div class="caja"><div class="caja__cab"><h3>Sectores</h3><a class="tenue" href="#mapa">Dibujar sectores en el mapa</a></div><div data-region="sectores">${regionSectores()}</div></div>
    <div class="caja"><div class="caja__cab"><h3>Triaje y evacuación</h3><a class="tenue" href="#victimas">Registro completo</a></div>
      <div class="caja__cuerpo" data-region="triaje-pma">${regionTriajePma()}</div>
      ${puedeEditar() ? formVictima() : ''}
      <div data-region="evacuacion">${regionEvacuacion()}</div>
    </div>
  </div>`;
}
function regionOrganigrama() {
  if (!E.d.puestos.length) return '<p class="vacio">Sin puestos de mando definidos.</p>';
  return L_AMBITOS.map((amb) => {
    const ps = E.d.puestos.filter((p) => p.ambito === amb); if (!ps.length) return '';
    return `<div class="org__grupo"><h4>${esc(amb)}</h4><ul class="org">${ps.map((p) => `<li class="org__puesto"><span class="org__funcion">${esc(p.funcion)}${p.sector ? ` · ${esc(p.sector)}` : ''}</span>
      ${puedeEditar() ? `<input class="mini" data-cambiar="puestos:${p.id}:titular" value="${esc(p.titular || '')}" maxlength="80" aria-label="Titular de ${esc(p.funcion)}" placeholder="Sin titular" />` : `<strong>${esc(p.titular || 'Sin titular')}</strong>`}
      <span class="tenue">${[p.organismo, p.canal && `Canal ${p.canal}`, p.contacto].filter(Boolean).map(esc).join(' · ')}</span></li>`).join('')}</ul></div>`;
  }).join('');
}
function regionSectores() {
  const lista = sectores();
  if (!lista.length) return '<p class="vacio">Sin sectores. Dibújalos en el mapa como «Sector» o asigna un sector a los recursos.</p>';
  return `<div class="tabla-env"><table><thead><tr><th>Sector</th><th>Jefe</th><th>Recursos</th><th>Incidencias activas</th><th>Víctimas</th></tr></thead><tbody>
  ${lista.map((s) => { const jefe = E.d.puestos.find((p) => p.sector === s && /jefe/i.test(p.funcion)); const rs = E.d.recursos.filter((r) => r.sector === s); const vs = E.d.asistencias.filter((a) => a.sector === s);
    return `<tr><td><strong>${esc(s)}</strong></td><td>${esc(jefe?.titular || '—')}</td><td>${rs.map((r) => `<span class="chip e-${cls(r.estado)}">${esc(r.indicativo)}</span>`).join(' ') || '<span class="tenue">—</span>'}</td>
      <td class="tabular">${E.d.incidencias.filter((i) => i.sector === s && i.estado !== 'Cerrada').length}</td>
      <td>${L_COLORES.map((c) => { const n = vs.filter((v) => v.color === c).length; return n ? `<span class="chip t-${c}">${n} ${c.toLowerCase()}</span>` : ''; }).join(' ') || '<span class="tenue">—</span>'}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}
function regionTriajePma() {
  const a = E.d.asistencias;
  const evac = a.filter((x) => x.salida).length;
  return `<div class="triaje triaje--grande">${L_COLORES.map((c) => `<div class="t-${c}"><b class="tabular">${a.filter((x) => x.color === c).length}</b><small>${c}</small><small class="tenue">${a.filter((x) => x.color === c && x.destino === 'Pendiente').length} pend.</small></div>`).join('')}</div>
    <p class="tenue">${a.length} víctimas · ${evac} evacuadas · ${a.filter((x) => x.destino === 'Pendiente').length} pendientes de destino</p>`;
}
function formVictima() {
  return `<form class="caja__cuerpo form" data-form="asistencias">
    <label class="campo"><span>N.º de tarjeta</span><input name="tarjeta" required maxlength="20" pattern="[A-Za-z0-9\\-]{1,20}" placeholder="T-0006" autocomplete="off" spellcheck="false" /></label>
    <label class="campo"><span>Color</span><select name="color">${opciones(L_COLORES, 'Verde')}</select></label>
    <label class="campo"><span>Incidencia</span><select name="incidencia_id">${opciones(E.d.incidencias.filter((i) => i.estado !== 'Cerrada').map((i) => [i.id, `${codInc(i)} · ${i.tipo} · ${i.lugar}`]), '', 'Sin incidencia')}</select></label>
    <label class="campo"><span>Sector</span><input name="sector" maxlength="60" list="lista-sectores" /></label>
    <div class="acciones"><button class="btn btn--prim" type="submit">Registrar víctima</button></div>
    <p class="aviso-datos ancho">Sin filiación: solo el número de la tarjeta de triaje. Nunca nombres, DNI ni datos clínicos.</p>
  </form>`;
}
function regionEvacuacion() {
  const orden = { Rojo: 0, Amarillo: 1, Verde: 2, Negro: 3 };
  const pend = E.d.asistencias.filter((a) => a.destino === 'Pendiente' && a.color !== 'Negro').sort((x, y) => orden[x.color] - orden[y.color] || x.hora.localeCompare(y.hora));
  const hechas = E.d.asistencias.filter((a) => a.salida).sort((x, y) => y.salida.localeCompare(x.salida));
  const vehic = E.d.recursos.filter((r) => ['SVB', 'SVA', 'SVAE'].includes(r.tipo) && r.estado !== 'Fuera de servicio');
  return `<div class="dos dos--sin-hueco">
    <div><h4 class="sub">Pendientes de evacuación <span class="tabular">${pend.length}</span></h4>
      ${pend.length ? `<ul class="lista">${pend.map((a) => `<li><div class="lin"><span class="estado t-${esc(a.color)}">${esc(a.color)}</span><strong class="tabular">${esc(a.tarjeta)}</strong><span class="tenue crece">${esc(a.sector || '')} · espera ${crono(a.hora, a.color === 'Rojo' ? 600 : 1800)}</span></div>
        ${puedeEditar() ? `<form class="lin evacuar" data-evacuar="${a.id}">
          <select name="recurso_id" class="mini" required aria-label="Recurso para evacuar ${esc(a.tarjeta)}">${opciones(vehic.map((r) => [r.id, `${r.indicativo} · ${r.estado}`]), '', 'Recurso…')}</select>
          <input name="hospital" class="mini" maxlength="80" placeholder="Hospital de destino" required aria-label="Hospital de destino de ${esc(a.tarjeta)}" />
          <button class="btn btn--peq btn--prim" type="submit">Evacuar</button>
          <button class="btn btn--peq" type="button" data-alta-situ="${a.id}">Alta in situ</button></form>` : ''}</li>`).join('')}</ul>` : '<p class="vacio">Nadie pendiente de evacuación.</p>'}
    </div>
    <div><h4 class="sub">Evacuadas <span class="tabular">${hechas.length}</span></h4>
      ${hechas.length ? `<ul class="lista">${hechas.map((a) => `<li><div class="lin"><span class="estado t-${esc(a.color)}">${esc(a.color)}</span><strong class="tabular">${esc(a.tarjeta)}</strong><span class="crece">${esc(porId('recursos', a.recurso_id)?.indicativo || '')} → ${esc(a.hospital || '')}</span><span class="tabular tenue">${hora(a.salida)}</span></div></li>`).join('')}</ul>` : '<p class="vacio">Ninguna todavía.</p>'}
    </div>
  </div>`;
}

// ================================================================ COMUNICACIONES
function vistaComunicaciones() {
  if (!E.disp) return sinDisp();
  return `<div class="vista">
    <div class="cabeza"><h2>Comunicaciones</h2><span class="tenue">Registro de mensajes, malla de canales y directorio</span></div>
    <div class="caja"><div class="caja__cab"><h3>Registro de mensajes</h3>
      <label class="lin"><span class="tenue">Canal</span><select class="mini" id="filtro-canal">${opciones(E.d.canales.map((c) => c.nombre), E.filtroCanal, 'Todos')}</select></label></div>
      ${puedeEditar() ? `<form class="caja__cuerpo form form--mensaje" data-form="mensajes">
        <label class="campo"><span>De</span><input name="de" required maxlength="40" list="lista-indicativos" placeholder="PMA" /></label>
        <label class="campo"><span>Para</span><input name="para" required maxlength="40" list="lista-indicativos" placeholder="CECOP" /></label>
        <label class="campo"><span>Canal</span><select name="canal">${opciones(E.d.canales.map((c) => c.nombre), '', '—')}</select></label>
        <label class="campo"><span>Prioridad</span><select name="prioridad">${opciones(L_PRIO_MSJ, 'Rutina')}</select></label>
        <label class="campo"><span>Incidencia</span><select name="incidencia_id">${opciones(E.d.incidencias.filter((i) => i.estado !== 'Cerrada').map((i) => [i.id, `${codInc(i)} · ${i.lugar}`]), '', '—')}</select></label>
        <label class="campo ancho"><span>Mensaje</span><input name="texto" required maxlength="500" placeholder="Texto del mensaje tal como se transmite" /></label>
        <div class="acciones"><button class="btn btn--prim" type="submit">Registrar</button></div>
      </form><datalist id="lista-indicativos">${opciones(['CECOP', 'PMA', 'Sala', ...E.d.recursos.map((r) => r.indicativo), ...E.d.puestos.map((p) => p.titular).filter(Boolean)])}</datalist>` : ''}
      <div data-region="mensajes">${regionMensajes()}</div>
    </div>
    <div class="dos">
      <div class="caja"><div class="caja__cab"><h3>Malla de canales</h3></div>
        ${puedeEditar() ? `<form class="caja__cuerpo form" data-form="canales">
          <label class="campo"><span>Nombre</span><input name="nombre" required maxlength="40" placeholder="Mando" /></label>
          <label class="campo"><span>Sistema</span><select name="sistema">${opciones(L_SISTEMAS, 'DMR')}</select></label>
          <label class="campo"><span>Grupo o frecuencia</span><input name="identificador" maxlength="40" placeholder="TG, frecuencia o número" /></label>
          <label class="campo"><span>Uso</span><input name="uso" maxlength="120" placeholder="Quién lo usa y para qué" /></label>
          <div class="acciones"><button class="btn btn--prim" type="submit">Añadir canal</button></div>
        </form>` : ''}
        <div class="tabla-env" data-region="canales">${regionCanales()}</div>
      </div>
      <div class="caja"><div class="caja__cab"><h3>Directorio</h3><input class="mini" id="busca-dir" type="search" placeholder="Buscar" aria-label="Buscar en el directorio" value="${esc(E.buscaDir)}" /></div>
        ${puedeEditar() ? `<form class="caja__cuerpo form" data-form="directorio">
          <label class="campo"><span>Nombre o puesto</span><input name="nombre" required maxlength="80" /></label>
          <label class="campo"><span>Organismo</span><input name="organismo" maxlength="80" /></label>
          <label class="campo"><span>Teléfono</span><input name="telefono" maxlength="30" inputmode="tel" /></label>
          <label class="campo"><span>Indicativo</span><input name="indicativo" maxlength="30" /></label>
          <div class="acciones"><button class="btn btn--prim" type="submit">Añadir contacto</button></div>
        </form>` : ''}
        <div class="tabla-env" data-region="directorio">${regionDirectorio()}</div>
      </div>
    </div>
  </div>`;
}
function regionMensajes() {
  const lista = E.d.mensajes.filter((m) => !E.filtroCanal || m.canal === E.filtroCanal);
  if (!lista.length) return '<p class="vacio">Sin mensajes registrados.</p>';
  return `<div class="tabla-env"><table><thead><tr><th>Hora</th><th>De → Para</th><th>Canal</th><th>Prioridad</th><th>Mensaje</th><th>Incidencia</th></tr></thead><tbody>
  ${lista.map((m) => { const i = porId('incidencias', m.incidencia_id); return `<tr class="msj-${cls(m.prioridad)}"><td class="tabular">${hora(m.hora)}</td><td><strong>${esc(m.de)}</strong> → ${esc(m.para)}</td><td>${esc(m.canal || '—')}</td>
    <td><span class="estado e-${cls(m.prioridad)}">${esc(m.prioridad)}</span></td><td>${esc(m.texto)}</td><td>${i ? `<button class="enlace" type="button" data-sel="${i.id}">${codInc(i)}</button>` : '—'}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}
function regionCanales() {
  if (!E.d.canales.length) return '<p class="vacio">Sin canales definidos.</p>';
  return `<table><thead><tr><th>Canal</th><th>Sistema</th><th>Grupo / frec.</th><th>Uso</th></tr></thead><tbody>
  ${E.d.canales.map((c) => `<tr><td><strong>${esc(c.nombre)}</strong></td><td>${esc(c.sistema)}</td><td class="tabular">${esc(c.identificador || '—')}</td><td>${esc(c.uso || '')}${c.organismo ? `<br><span class="tenue">${esc(c.organismo)}</span>` : ''}</td></tr>`).join('')}</tbody></table>`;
}
function regionDirectorio() {
  const b = E.buscaDir.trim().toLowerCase();
  const lista = E.d.directorio.filter((c) => !b || [c.nombre, c.cargo, c.organismo, c.telefono, c.indicativo].some((x) => String(x || '').toLowerCase().includes(b)));
  if (!lista.length) return '<p class="vacio">Sin contactos.</p>';
  return `<table><thead><tr><th>Contacto</th><th>Organismo</th><th>Teléfono</th><th>Indicativo</th></tr></thead><tbody>
  ${lista.map((c) => `<tr><td><strong>${esc(c.nombre)}</strong>${c.cargo ? `<br><span class="tenue">${esc(c.cargo)}</span>` : ''}</td><td>${esc(c.organismo || '')}</td>
    <td class="tabular">${c.telefono && /^[+\d\s]{6,}$/.test(c.telefono) ? `<a href="tel:${esc(c.telefono.replace(/\s/g, ''))}">${esc(c.telefono)}</a>` : esc(c.telefono || '—')}</td><td>${esc(c.indicativo || '—')}</td></tr>`).join('')}</tbody></table>`;
}

// ================================================================ REGISTROS
function vistaIncidencias() {
  return `<div class="vista">
    <div class="cabeza"><h2>Incidencias</h2>
      <div class="lin" role="group" aria-label="Filtro">${[['activas', 'Activas'], ['todas', 'Todas']].map(([v, t]) => `<button class="btn btn--peq" type="button" data-filtro-inc="${v}" aria-pressed="${E.filtroInc === v}">${t}</button>`).join('')}</div></div>
    <div class="caja tabla-env" data-region="incidencias">${regionIncidencias()}</div>
  </div>`;
}
function regionIncidencias() {
  const lista = E.d.incidencias.filter((i) => E.filtroInc === 'todas' || i.estado !== 'Cerrada').sort((x, y) => (x.estado === 'Cerrada') - (y.estado === 'Cerrada') || y.hora.localeCompare(x.hora));
  if (!lista.length) return `<p class="vacio">${E.filtroInc === 'activas' ? 'Sin incidencias activas.' : 'Sin incidencias registradas.'}</p>`;
  return `<table><thead><tr><th>Código</th><th>Alta</th><th>Prio.</th><th>Tipo</th><th>Lugar</th><th>Origen</th><th>Recursos</th><th>Estado</th><th>Llegada</th><th>Duración</th></tr></thead><tbody>
  ${lista.map((i) => { const rs = [...new Set(E.d.asignaciones.filter((a) => a.incidencia_id === i.id).map((a) => porId('recursos', a.recurso_id)?.indicativo).filter(Boolean))];
    return `<tr><td><button class="enlace" type="button" data-sel="${i.id}">${codInc(i)}</button></td><td class="tabular">${hora(i.hora)}</td><td>${prio(i.prioridad)}</td>
    <td>${esc(i.tipo)}${i.subtipo ? `<br><span class="tenue">${esc(i.subtipo)}</span>` : ''}</td><td>${esc(i.lugar)}</td><td>${esc(i.origen || '')}</td><td>${rs.map(esc).join(', ') || '<span class="tenue">—</span>'}</td>
    <td>${puedeEditar() ? `<select class="mini" data-cambiar="incidencias:${i.id}:estado" aria-label="Estado de ${codInc(i)}">${opciones(L_EST_INC, i.estado)}</select>` : est(i.estado)}</td>
    <td class="tabular">${dur(tRespuesta(i))}</td><td class="tabular tenue">${i.estado === 'Cerrada' ? dur(entre(i.hora, i.cerrada)) : crono(i.hora)}</td></tr>`; }).join('')}
  </tbody></table>`;
}

function vistaRecursos() {
  const unidades = E.perfiles.filter((p) => p.rol === 'unidad' && p.activo);
  return `<div class="vista">
    <div class="cabeza"><h2>Recursos del dispositivo</h2><span class="tenue">${E.d.recursos.length} recursos · ${E.d.recursos.filter((r) => r.estado === 'Disponible').length} disponibles</span></div>
    <datalist id="lista-sectores">${opciones(sectores())}</datalist>
    ${puedeEditar() ? `<form class="caja caja__cuerpo form" data-form="recursos">
      <label class="campo"><span>Indicativo</span><input name="indicativo" required maxlength="30" placeholder="SVB-3" /></label>
      <label class="campo"><span>Tipo</span><select name="tipo">${opciones(L_TIPOS_REC, 'SVB')}</select></label>
      <label class="campo"><span>Ubicación</span><input name="ubicacion" maxlength="120" placeholder="Base, tramo, calle…" /></label>
      <label class="campo"><span>Dotación</span><input name="dotacion" maxlength="200" placeholder="2 TES" /></label>
      <label class="campo"><span>Canal</span><input name="canal" maxlength="40" /></label>
      <label class="campo"><span>Sector</span><input name="sector" maxlength="60" list="lista-sectores" /></label>
      <label class="campo"><span>Vehículo</span><select name="vehiculo_id">${opciones(E.d.vehiculos.filter((v) => v.estado !== 'Baja').map((v) => [v.id, `${v.indicativo} · ${v.matricula || v.tipo}`]), '', 'Sin vehículo')}</select></label>
      <div class="acciones"><button class="btn btn--prim" type="submit">Añadir recurso</button></div>
    </form>` : ''}
    ${esCoord() ? `<p class="tenue">Para que una unidad envíe su posición y estados desde el móvil, crea su cuenta (rol «Unidad móvil» en <a href="#usuarios">Usuarios</a>) y vincúlala aquí en la columna «Cuenta móvil». ${unidades.length ? '' : 'Ahora no hay ninguna cuenta de unidad activa.'}</p>` : ''}
    <div class="caja tabla-env" data-region="recursos">${regionRecursos(unidades)}</div>
  </div>`;
}
function regionRecursos(unidades = E.perfiles.filter((p) => p.rol === 'unidad' && p.activo)) {
  if (!E.d.recursos.length) return '<p class="vacio">Sin recursos en este dispositivo.</p>';
  return `<table><thead><tr><th>Indicativo</th><th>Tipo</th><th>Estado</th><th>Sector</th><th>Ubicación</th><th>Dotación</th><th>Canal</th><th>Vehículo</th><th>Cuenta móvil</th><th>Posición</th></tr></thead><tbody>
  ${E.d.recursos.map((r) => `<tr><td><strong>${esc(r.indicativo)}</strong></td><td>${esc(r.tipo)}</td>
    <td><select class="mini" data-cambiar="recursos:${r.id}:estado" aria-label="Estado de ${esc(r.indicativo)}"${dis()}>${opciones(L_EST_REC, r.estado)}</select></td>
    <td><input class="mini" value="${esc(r.sector || '')}" data-cambiar="recursos:${r.id}:sector" list="lista-sectores" aria-label="Sector de ${esc(r.indicativo)}" maxlength="60" style="width:110px"${dis()} /></td>
    <td><input class="mini" value="${esc(r.ubicacion || '')}" data-cambiar="recursos:${r.id}:ubicacion" aria-label="Ubicación de ${esc(r.indicativo)}" maxlength="120" style="min-width:140px"${dis()} /></td>
    <td>${esc(r.dotacion || '')}</td><td>${esc(r.canal || '')}</td>
    <td><select class="mini" data-cambiar="recursos:${r.id}:vehiculo_id" aria-label="Vehículo de ${esc(r.indicativo)}"${dis()}>${opciones(E.d.vehiculos.map((v) => [v.id, v.indicativo]), r.vehiculo_id, '—')}</select></td>
    <td>${esCoord() ? `<select class="mini" data-cambiar="recursos:${r.id}:usuario_id" aria-label="Cuenta móvil de ${esc(r.indicativo)}">${opciones(unidades.map((p) => [p.id, p.nombre]), r.usuario_id, 'Ninguna')}</select>` : (r.usuario_id ? 'Vinculada' : '<span class="tenue">—</span>')}</td>
    <td>${gps(r)}${puedeEditar() ? ` <a class="btn btn--peq" href="#mapa" data-situar="recursos:${r.id}">Situar</a>` : ''}</td></tr>`).join('')}
  </tbody></table>`;
}

function vistaVictimas() {
  const a = E.d.asistencias;
  return `<div class="vista">
    <div class="cabeza"><h2>Víctimas</h2><span class="tenue">Sin filiación: cada víctima se identifica solo por su tarjeta de triaje.</span></div>
    <div class="caja caja__cuerpo triaje" style="max-width:560px" data-region="triaje">${L_COLORES.map((c) => `<div class="t-${c}"><b class="tabular">${a.filter((x) => x.color === c).length}</b><small>${c}</small></div>`).join('')}</div>
    <datalist id="lista-sectores">${opciones(sectores())}</datalist>
    ${puedeEditar() ? `<div class="caja">${formVictima()}</div>` : ''}
    <div class="caja tabla-env" data-region="victimas">${regionVictimas()}</div>
  </div>`;
}
function regionVictimas() {
  if (!E.d.asistencias.length) return '<p class="vacio">Sin víctimas registradas.</p>';
  return `<table><thead><tr><th>Hora</th><th>Tarjeta</th><th>Color</th><th>Incidencia</th><th>Sector</th><th>Destino</th><th>Hospital</th><th>Recurso</th><th>Salida</th></tr></thead><tbody>
  ${E.d.asistencias.map((a) => { const i = porId('incidencias', a.incidencia_id); return `<tr><td class="tabular">${hora(a.hora)}</td><td><strong class="tabular">${esc(a.tarjeta)}</strong></td>
    <td><select class="mini t-${esc(a.color)}" data-cambiar="asistencias:${a.id}:color" aria-label="Color de la tarjeta ${esc(a.tarjeta)}"${dis()}>${opciones(L_COLORES, a.color)}</select></td>
    <td>${i ? codInc(i) : '<span class="tenue">—</span>'}</td><td>${esc(a.sector || '—')}</td>
    <td><select class="mini" data-cambiar="asistencias:${a.id}:destino" aria-label="Destino de la tarjeta ${esc(a.tarjeta)}"${dis()}>${opciones(L_DESTINOS, a.destino)}</select></td>
    <td><input class="mini" value="${esc(a.hospital || '')}" data-cambiar="asistencias:${a.id}:hospital" maxlength="80" aria-label="Hospital de la tarjeta ${esc(a.tarjeta)}"${dis()} /></td>
    <td><select class="mini" data-cambiar="asistencias:${a.id}:recurso_id" aria-label="Recurso de traslado de ${esc(a.tarjeta)}"${dis()}>${opciones(E.d.recursos.map((r) => [r.id, r.indicativo]), a.recurso_id, '—')}</select></td>
    <td class="tabular">${hora(a.salida)}</td></tr>`; }).join('')}
  </tbody></table>`;
}

const NOMBRE_TABLA = { dispositivos: 'dispositivo', recursos: 'recurso', incidencias: 'incidencia', asignaciones: 'asignación', asistencias: 'víctima', sitac: 'SITAC', vehiculos: 'vehículo', repostajes: 'repostaje', organismos: 'organismo', comunicados: 'comunicado', diario: 'diario', puestos: 'puesto de mando', canales: 'canal', mensajes: 'mensaje', directorio: 'contacto' };
function describir(b) {
  const d = b.detalle || {};
  const ref = b.tabla === 'recursos' ? porId('recursos', b.registro_id)?.indicativo || d.indicativo
    : b.tabla === 'asistencias' ? `tarjeta ${porId('asistencias', b.registro_id)?.tarjeta || d.tarjeta || ''}`
      : b.tabla === 'incidencias' ? (porId('incidencias', b.registro_id) ? codInc(porId('incidencias', b.registro_id)) : `${d.tipo || ''} en ${d.lugar || ''}`)
        : b.tabla === 'asignaciones' ? `${porId('recursos', d.recurso_id || porId('asignaciones', b.registro_id)?.recurso_id)?.indicativo || ''} → ${porId('incidencias', d.incidencia_id) ? codInc(porId('incidencias', d.incidencia_id)) : ''}`
          : d.nombre || d.asunto || d.funcion || d.simbolo || (d.texto ? String(d.texto).slice(0, 40) : '');
  const cambios = b.accion === 'Cambio' ? Object.entries(d).map(([k, v]) => {
    if (k === 'recurso_id') return `recurso → ${porId('recursos', v)?.indicativo || 'ninguno'}`;
    if (k === 'vehiculo_id') return `vehículo → ${porId('vehiculos', v)?.indicativo || 'ninguno'}`;
    if (k === 'usuario_id') return v ? 'cuenta móvil vinculada' : 'cuenta móvil desvinculada';
    if (k === 'visible') return v ? 'mostrado' : 'retirado del mapa';
    if (k === 'nivel') return `situación operativa → ${v}`;
    if (['en_camino', 'en_lugar', 'traslado', 'en_hospital', 'fin', 'activo'].includes(k)) return '';
    return `${k} → ${typeof v === 'object' ? '…' : v}`;
  }).filter(Boolean).join(', ') : '';
  if (b.tabla === 'asignaciones' && b.accion === 'Cambio' && !cambios) return '';
  return `${b.accion === 'Alta' ? 'Alta de' : 'Cambio en'} ${NOMBRE_TABLA[b.tabla] || b.tabla} <strong>${esc(ref)}</strong>${cambios ? `: ${esc(cambios)}` : ''}`;
}
function vistaBitacora() {
  return `<div class="vista"><div class="cabeza"><h2>Bitácora del dispositivo</h2><span class="tenue">Registro automático e inalterable de altas y cambios, con usuario y hora</span></div>
    <div class="caja" data-region="bitacora">${regionBitacora()}</div></div>`;
}
function regionBitacora() {
  const filas = E.d.bitacora.map((b) => [b, describir(b)]).filter(([, t]) => t);
  if (!filas.length) return '<p class="vacio">Sin movimientos.</p>';
  return `<ul class="lista">${filas.map(([b, t]) => `<li><span class="lin"><span class="tabular tenue">${hora(b.hora)}</span><span class="crece" style="white-space:normal">${t}</span><span class="tenue">${esc(b.usuario_nombre || '')}</span></span></li>`).join('')}</ul>`;
}

// ================================================================ INFORME (imprimible)
function vistaInforme() {
  const dsp = dispActual(); if (!dsp) return sinDisp();
  const inc = [...E.d.incidencias].sort((a, b) => a.hora.localeCompare(b.hora)), a = E.d.asistencias;
  const resp = inc.map(tRespuesta).filter((x) => x != null);
  const hechos = [
    ...E.d.diario.map((x) => ({ h: x.hora, t: `${x.clase}: ${x.texto}`, q: [x.origen, x.destino].filter(Boolean).join(' → ') })),
    ...inc.map((i) => ({ h: i.hora, t: `Alta ${codInc(i)} · ${i.tipo}${i.subtipo ? ` (${i.subtipo})` : ''} en ${i.lugar}`, q: i.origen })),
    ...inc.filter((i) => i.cerrada).map((i) => ({ h: i.cerrada, t: `Cierre ${codInc(i)}`, q: '' })),
    ...E.d.comunicados.filter((c) => c.estado === 'Emitido').map((c) => ({ h: c.emitido, t: `Comunicado emitido (${c.tipo}): ${c.asunto}`, q: c.destinatarios })),
  ].sort((x, y) => x.h.localeCompare(y.h));
  return `<div class="vista informe">
    <div class="cabeza no-imprimir"><h2>Informe del dispositivo</h2><button class="btn btn--prim" type="button" id="imprimir">Imprimir o guardar en PDF</button></div>
    <article class="hoja">
      <header class="hoja__cab"><img src="marca/DDE_logo_360.png" width="180" height="42" alt="${esc(config.entidad || '')}" />
        <div><h1>${esc(dsp.nombre)}</h1><p>${esc(dsp.tipo)}${dsp.tipo === 'Simulacro' ? ' (ejercicio, no es una emergencia real)' : ''} · ${esc(dsp.lugar || '')}</p>
        <p>Inicio ${fecha(dsp.inicio)} ${hora(dsp.inicio)}${dsp.fin ? ` · Fin ${fecha(dsp.fin)} ${hora(dsp.fin)}` : ' · En curso'} · Informe generado ${fecha(new Date().toISOString())} ${hora(new Date().toISOString())}</p></div></header>
      <section><h2>Resumen</h2><dl class="datos datos--fila">
        <div><dt>Situación operativa</dt><dd>${esc(NIVELES[dsp.nivel ?? 0][1])}</dd></div><div><dt>Plan</dt><dd>${esc(dsp.plan || '—')}</dd></div><div><dt>Dirección</dt><dd>${esc(dsp.director || '—')}</dd></div>
        <div><dt>Incidencias</dt><dd>${inc.length} (${inc.filter((i) => i.estado !== 'Cerrada').length} abiertas)</dd></div>
        <div><dt>Llegada media del primer recurso</dt><dd>${resp.length ? dur(resp.reduce((s, x) => s + x, 0) / resp.length) : '—'}</dd></div>
        <div><dt>Víctimas</dt><dd>${a.length}: ${L_COLORES.map((c) => `${a.filter((x) => x.color === c).length} ${c.toLowerCase()}`).join(', ')}</dd></div>
        <div><dt>Evacuadas</dt><dd>${a.filter((x) => x.salida).length}</dd></div><div><dt>Recursos</dt><dd>${E.d.recursos.length}</dd></div><div><dt>Organismos</dt><dd>${E.d.organismos.map((o) => o.nombre).map(esc).join(', ') || '—'}</dd></div>
      </dl>${dsp.objetivos ? `<p><strong>Objetivos:</strong> ${esc(dsp.objetivos)}</p>` : ''}</section>
      <section><h2>Incidencias</h2><table><thead><tr><th>Código</th><th>Alta</th><th>Tipo</th><th>Lugar</th><th>Recursos</th><th>Llegada</th><th>Cierre</th></tr></thead><tbody>
        ${inc.map((i) => `<tr><td>${codInc(i)}</td><td>${hora(i.hora)}</td><td>${esc(i.tipo)}${i.subtipo ? ` · ${esc(i.subtipo)}` : ''}</td><td>${esc(i.lugar)}</td>
        <td>${[...new Set(E.d.asignaciones.filter((x) => x.incidencia_id === i.id).map((x) => porId('recursos', x.recurso_id)?.indicativo).filter(Boolean))].map(esc).join(', ')}</td><td>${dur(tRespuesta(i))}</td><td>${hora(i.cerrada)}</td></tr>`).join('')}</tbody></table></section>
      <section><h2>Víctimas (sin filiación)</h2><table><thead><tr><th>Tarjeta</th><th>Color</th><th>Destino</th><th>Hospital</th><th>Recurso</th><th>Salida</th></tr></thead><tbody>
        ${a.map((x) => `<tr><td>${esc(x.tarjeta)}</td><td>${esc(x.color)}</td><td>${esc(x.destino)}</td><td>${esc(x.hospital || '')}</td><td>${esc(porId('recursos', x.recurso_id)?.indicativo || '')}</td><td>${hora(x.salida)}</td></tr>`).join('')}</tbody></table></section>
      <section><h2>Cronología</h2><table><thead><tr><th>Hora</th><th>Hecho</th><th>Origen / destino</th></tr></thead><tbody>
        ${hechos.map((c) => `<tr><td>${hora(c.h)}</td><td>${esc(c.t)}</td><td>${esc(c.q || '')}</td></tr>`).join('')}</tbody></table></section>
      <section><h2>Comunicados emitidos</h2>${E.d.comunicados.filter((c) => c.estado === 'Emitido').map((c) => `<p><strong>${hora(c.emitido)} · ${esc(c.asunto)}</strong> (${esc(c.tipo)})<br>${esc(c.texto)}</p>`).join('') || '<p>Ninguno.</p>'}</section>
      <footer class="hoja__pie">Generado con ${esc(config.nombre)} · ${esc(config.entidad || '')}. Documento de uso interno.</footer>
    </article>
  </div>`;
}

// ================================================================ ADMINISTRACIÓN
function fechaAviso(f) {
  const n = diasHasta(f); if (n == null) return '<span class="tenue">—</span>';
  if (n < 0) return `<span class="alerta-fecha">${fecha(f)} · vencida</span>`;
  if (n <= 30) return `<span class="aviso-fecha">${fecha(f)} · ${n} días</span>`;
  return `<span class="tabular">${fecha(f)}</span>`;
}
function vistaFlota() {
  const desde = Date.now() - 30 * 86400000;
  const rec = E.d.repostajes.filter((r) => new Date(r.fecha) >= desde);
  const litros = rec.reduce((s, r) => s + Number(r.litros), 0), importe = rec.reduce((s, r) => s + Number(r.importe || 0), 0);
  return `<div class="vista">
    <div class="cabeza"><h2>Flota</h2><span class="tenue">${E.d.vehiculos.filter((v) => v.estado !== 'Baja').length} vehículos activos · últimos 30 días: ${fmtNum.format(litros)} L, ${fmtNum.format(importe)} €</span></div>
    ${esCoord() ? `<form class="caja caja__cuerpo form" data-form="vehiculos">
      <label class="campo"><span>Indicativo</span><input name="indicativo" required maxlength="30" placeholder="AMB-05" /></label>
      <label class="campo"><span>Matrícula</span><input name="matricula" maxlength="12" placeholder="0000XXX" autocomplete="off" /></label>
      <label class="campo"><span>Tipo</span><select name="tipo">${opciones(L_TIPOS_VEH, 'SVB')}</select></label>
      <label class="campo"><span>Kilómetros</span><input name="km" type="number" min="0" inputmode="numeric" /></label>
      <label class="campo"><span>ITV hasta</span><input name="itv" type="date" /></label>
      <label class="campo"><span>Seguro hasta</span><input name="seguro" type="date" /></label>
      <div class="acciones"><button class="btn btn--prim" type="submit">Añadir vehículo</button></div>
    </form>` : ''}
    <div class="caja tabla-env" data-region="flota">${regionFlota()}</div>
    <div class="dos">
      ${puedeEditar() ? `<form class="caja caja__cuerpo form" data-form="repostajes">
        <label class="campo"><span>Vehículo</span><select name="vehiculo_id" required>${opciones(E.d.vehiculos.filter((v) => v.estado !== 'Baja').map((v) => [v.id, v.indicativo]), '', 'Elegir…')}</select></label>
        <label class="campo"><span>Litros</span><input name="litros" type="number" step="0.01" min="0.01" max="499" required inputmode="decimal" /></label>
        <label class="campo"><span>Importe (€)</span><input name="importe" type="number" step="0.01" min="0" inputmode="decimal" /></label>
        <label class="campo"><span>Km</span><input name="km" type="number" min="0" inputmode="numeric" /></label>
        <div class="acciones"><button class="btn btn--prim" type="submit">Registrar repostaje</button></div>
      </form>` : '<div></div>'}
      <div class="caja"><div class="caja__cab"><h3>Repostajes recientes</h3></div><div data-region="repostajes">
        ${E.d.repostajes.length ? `<ul class="lista">${E.d.repostajes.slice(0, 12).map((r) => `<li><span class="lin"><span class="tabular tenue">${fecha(r.fecha)} ${hora(r.fecha)}</span><strong class="crece">${esc(porId('vehiculos', r.vehiculo_id)?.indicativo || '')}</strong><span class="tabular">${fmtNum.format(r.litros)} L${r.importe != null ? ` · ${fmtNum.format(r.importe)} €` : ''}${r.km ? ` · ${fmtNum.format(r.km)} km` : ''}</span></span></li>`).join('')}</ul>` : '<p class="vacio">Sin repostajes.</p>'}
      </div></div>
    </div>
  </div>`;
}
function regionFlota() {
  if (!E.d.vehiculos.length) return '<p class="vacio">Sin vehículos.</p>';
  return `<table><thead><tr><th>Indicativo</th><th>Matrícula</th><th>Tipo</th><th>Estado</th><th>Km</th><th>ITV</th><th>Seguro</th><th>En dispositivo</th></tr></thead><tbody>
  ${E.d.vehiculos.map((v) => { const r = E.d.recursos.find((x) => String(x.vehiculo_id) === String(v.id)); return `<tr><td><strong>${esc(v.indicativo)}</strong></td><td class="tabular">${esc(v.matricula || '')}</td><td>${esc(v.tipo)}</td>
    <td><select class="mini" data-cambiar="vehiculos:${v.id}:estado" aria-label="Estado de ${esc(v.indicativo)}"${dis(!esCoord())}>${opciones(L_EST_VEH, v.estado)}</select></td>
    <td class="tabular">${v.km != null ? fmtNum.format(v.km) : '—'}</td><td>${fechaAviso(v.itv)}</td><td>${fechaAviso(v.seguro)}</td>
    <td>${r ? `${esc(r.indicativo)} ${est(r.estado)}` : '<span class="tenue">—</span>'}</td></tr>`; }).join('')}
  </tbody></table>`;
}

function vistaDispositivos() {
  return `<div class="vista"><div class="cabeza"><h2>Dispositivos</h2><span class="tenue">Cada emergencia, evento o simulacro es un dispositivo con sus propios datos</span></div>
    <form class="caja caja__cuerpo form" data-form="dispositivos">
      <label class="campo"><span>Nombre</span><input name="nombre" required minlength="3" maxlength="120" placeholder="Incendio en nave · Polígono norte" /></label>
      <label class="campo"><span>Tipo</span><select name="tipo">${opciones(L_TIPO_DISP, 'Emergencia')}</select></label>
      <label class="campo"><span>Lugar</span><input name="lugar" maxlength="120" /></label>
      <label class="campo"><span>Plan</span><input name="plan" maxlength="160" placeholder="Plan aplicable" /></label>
      <div class="acciones"><button class="btn btn--prim" type="submit">Crear dispositivo</button></div>
    </form>
    <div class="caja tabla-env" data-region="dispositivos"><table><thead><tr><th>Nombre</th><th>Tipo</th><th>Lugar</th><th>Inicio</th><th>Situación</th><th>Estado</th><th><span class="oculto">Acciones</span></th></tr></thead><tbody>
      ${E.dispositivos.map((x) => `<tr><td><strong>${esc(x.nombre)}</strong></td><td>${esc(x.tipo || '')}</td><td>${esc(x.lugar || '')}</td><td class="tabular">${fecha(x.inicio)} ${hora(x.inicio)}</td>
        <td>${esc(NIVELES[x.nivel ?? 0][1])}</td><td>${x.activo ? '<span class="estado e-Disponible">Activo</span>' : '<span class="tenue">Cerrado</span>'}</td>
        <td><button class="btn btn--peq" type="button" data-disp-activo="${x.id}:${x.activo ? 0 : 1}">${x.activo ? 'Cerrar' : 'Reabrir'}</button></td></tr>`).join('') || '<tr><td colspan="7" class="vacio">Sin dispositivos.</td></tr>'}
    </tbody></table></div>
    ${E.motor.demo ? `<div class="caja caja__cuerpo lin"><span class="crece tenue">Demostración: vuelve al simulacro inicial de ejemplo.</span><button class="btn btn--peq" type="button" id="reiniciar-demo">Reiniciar datos de demostración</button></div>` : ''}
  </div>`;
}

function vistaUsuarios() {
  return `<div class="vista"><div class="cabeza"><h2>Usuarios</h2><span class="tenue">Roles y acceso al panel</span></div>
    <div class="caja caja__cuerpo">
      <p><strong>Dar de alta a una persona o unidad:</strong> ${E.motor.demo ? 'en el uso real, ' : ''}invítala desde Supabase (Authentication → Users → Add user → Send invitation). Su cuenta aparecerá aquí <strong>desactivada</strong>: asígnale el rol y actívala.</p>
      <ul class="roles">${ROLES.map(([r, t]) => `<li><strong>${esc(t)}</strong>: ${{ coordinador: 'todo, incluidos dispositivos, situación operativa, flota y usuarios.', operador: 'despacho, CECOP, PMA y comunicaciones; no crea dispositivos ni usuarios.', consulta: 've todo en directo, no cambia nada.', unidad: 'solo la web móvil: su servicio, sus estados y su posición.' }[r]}</li>`).join('')}</ul>
    </div>
    <div class="caja tabla-env" data-region="usuarios">${regionUsuarios()}</div>
  </div>`;
}
function regionUsuarios() {
  if (!E.perfiles.length) return '<p class="vacio">Sin usuarios.</p>';
  return `<table><thead><tr><th>Nombre</th><th>Rol</th><th>Acceso</th><th>Alta</th><th>Recurso vinculado</th></tr></thead><tbody>
  ${E.perfiles.map((p) => { const yo = p.id === E.usuario.id; const r = E.d.recursos.find((x) => x.usuario_id === p.id);
    return `<tr${p.activo ? '' : ' class="resaltada"'}><td><input class="mini" value="${esc(p.nombre)}" data-perfil="${esc(p.id)}:nombre" maxlength="80" aria-label="Nombre" />${yo ? ' <span class="tenue">(tú)</span>' : ''}</td>
    <td><select class="mini" data-perfil="${esc(p.id)}:rol" aria-label="Rol de ${esc(p.nombre)}"${yo ? ' disabled' : ''}>${opciones(ROLES, p.rol)}</select></td>
    <td><label class="lin"><input type="checkbox" data-perfil-activo="${esc(p.id)}"${p.activo ? ' checked' : ''}${yo ? ' disabled' : ''} /> ${p.activo ? 'Activo' : '<strong>Pendiente de activar</strong>'}</label></td>
    <td class="tabular tenue">${fecha(p.creado)}</td><td>${p.rol === 'unidad' ? (r ? esc(r.indicativo) : '<span class="tenue">Vincúlalo en Recursos</span>') : '—'}</td></tr>`; }).join('')}
  </tbody></table>`;
}

const VISTAS = { sala: vistaSala, mapa: vistaMapa, cecop: vistaCecop, pma: vistaPma, comunicaciones: vistaComunicaciones, incidencias: vistaIncidencias, recursos: vistaRecursos, victimas: vistaVictimas, bitacora: vistaBitacora, informe: vistaInforme, flota: vistaFlota, dispositivos: vistaDispositivos, usuarios: vistaUsuarios };

function despuesDePintar(v) {
  if (v === 'sala') {
    const f = document.getElementById('f-nueva');
    f?.tipo.addEventListener('change', () => { E.nueva = { ...(E.nueva || {}), tipo: f.tipo.value }; document.getElementById('lista-subtipos').innerHTML = opciones(SUBTIPOS[f.tipo.value]); });
  }
  document.getElementById('imprimir')?.addEventListener('click', () => print());
  document.getElementById('filtro-canal')?.addEventListener('change', (ev) => { E.filtroCanal = ev.target.value; pintar(true); });
  document.getElementById('busca-dir')?.addEventListener('input', (ev) => { E.buscaDir = ev.target.value; const r = document.querySelector('[data-region="directorio"]'); if (r) r.innerHTML = regionDirectorio(); });
}

// ---------------------------------------------------------------- eventos (delegados)
const NUMEROS = ['prioridad', 'recurso_id', 'incidencia_id', 'vehiculo_id', 'km', 'afectados', 'litros', 'importe'];
const MENSAJE_OK = { recursos: 'Recurso añadido', asistencias: 'Víctima registrada', vehiculos: 'Vehículo añadido', repostajes: 'Repostaje registrado', organismos: 'Organismo alertado', comunicados: 'Borrador guardado', diario: 'Anotado en el diario', puestos: 'Puesto añadido', canales: 'Canal añadido', mensajes: 'Mensaje registrado', directorio: 'Contacto añadido' };

document.addEventListener('submit', async (ev) => {
  const f = ev.target;
  if (f.id === 'f-nueva') { ev.preventDefault(); return crearIncidencia(f); }
  if (f.dataset.evacuar) { ev.preventDefault(); return evacuar(f); }
  if (!f.dataset.form) return;
  ev.preventDefault();
  const tabla = f.dataset.form;
  const fila = f.dataset.extra ? JSON.parse(f.dataset.extra) : {};
  for (const [k, v] of new FormData(f)) { const t = String(v).trim(); if (t !== '') fila[k] = NUMEROS.includes(k) ? Number(t) : t; }
  if (tabla === 'asistencias' && !/^[A-Za-z0-9-]{1,20}$/.test(fila.tarjeta || '')) { aviso('El número de tarjeta solo admite letras, números y guiones (sin espacios ni nombres).', true); f.tarjeta.focus(); return; }
  const btn = f.querySelector('button[type=submit]'); const txt = btn.textContent; btn.disabled = true; btn.textContent = 'Guardando…';
  let r;
  if (tabla === 'dispositivos') {
    r = await intenta(() => E.motor.crearDispositivo(fila), 'Dispositivo creado');
    if (r) { E.dispositivos = await E.motor.dispositivos(); E.disp = r.id; localStorage.setItem('panel-disp', r.id); await Promise.all(TABLAS.map(recargar)); suscribir(); }
  } else {
    if (!FLOTA.includes(tabla)) fila.dispositivo_id = E.disp;
    r = await intenta(() => E.motor.crear(tabla, fila), MENSAJE_OK[tabla]);
  }
  btn.disabled = false; btn.textContent = txt;
  if (r) { f.reset(); document.activeElement?.blur?.(); await recargarTras(tabla === 'dispositivos' ? 'dispositivos' : tabla); }
});

async function crearIncidencia(f) {
  const fila = { dispositivo_id: E.disp };
  for (const [k, v] of new FormData(f)) { const t = String(v).trim(); if (t !== '') fila[k] = NUMEROS.includes(k) ? Number(t) : t; }
  if (!fila.lugar) { aviso('Indica el lugar de la incidencia.', true); f.lugar.focus(); return; }
  if (E.nueva?.lat != null) Object.assign(fila, { lat: E.nueva.lat, lng: E.nueva.lng });
  const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
  const r = await intenta(() => E.motor.crear('incidencias', fila), 'Incidencia creada');
  btn.disabled = false;
  if (!r) return;
  E.nueva = null; f.reset(); E.capas?.temp.clearLayers();
  const b = f.querySelector('[data-marcar-nueva]'); if (b) b.textContent = 'Marcar en el mapa';
  document.activeElement?.blur?.();
  E.sel = r.id;
  await recargarTras('incidencias');
  document.querySelector('[data-asignar]')?.focus();
}

// Cerrar: los recursos que siguen asignados quedan libres (Disponible) y sus tiempos se cierran
async function cerrarIncidencia(id) {
  const recs = asigActivas(id).map((a) => porId('recursos', a.recurso_id)).filter(Boolean);
  if (recs.length && !confirm(`Al cerrar ${codInc(porId('incidencias', id))} quedarán disponibles: ${recs.map((r) => r.indicativo).join(', ')}. ¿Cerrar la incidencia?`)) { pintar(true); return; }
  for (const r of recs) if (r.estado !== 'Disponible') await intenta(() => E.motor.cambiar('recursos', r.id, { estado: 'Disponible' }));
  if (await intenta(() => E.motor.cambiar('incidencias', id, { estado: 'Cerrada' }), 'Incidencia cerrada')) { if (E.sel === id) E.sel = null; }
  await recargarTras('incidencias', 'asignaciones', 'recursos');
}

async function evacuar(f) {
  const id = Number(f.dataset.evacuar);
  const recurso_id = Number(f.recurso_id.value), hospital = f.hospital.value.trim();
  if (!recurso_id || !hospital) { aviso('Elige el recurso y escribe el hospital de destino.', true); return; }
  const r = await intenta(() => E.motor.cambiar('asistencias', id, { destino: 'Traslado', recurso_id, hospital, salida: new Date().toISOString() }), 'Evacuación registrada');
  if (r) { const rec = porId('recursos', recurso_id); if (rec && !['Traslado'].includes(rec.estado)) await intenta(() => E.motor.cambiar('recursos', recurso_id, { estado: 'Traslado' })); document.activeElement?.blur?.(); await recargarTras('asistencias', 'recursos', 'asignaciones'); }
}

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.dataset.cambiar) {
    const [tabla, id, campo] = el.dataset.cambiar.split(':');
    let valor = el.value.trim();
    valor = ['recurso_id', 'vehiculo_id', 'prioridad'].includes(campo) ? (valor ? Number(valor) : null) : valor || null;
    if (tabla === 'incidencias' && campo === 'estado' && valor === 'Cerrada') { el.blur(); await cerrarIncidencia(Number(id)); return; }
    await intenta(() => E.motor.cambiar(tabla, Number(id), { [campo]: valor }), 'Guardado');
    el.blur(); await recargarTras(tabla, ...(tabla === 'recursos' || tabla === 'incidencias' ? ['asignaciones', 'incidencias', 'recursos'] : []));
    return;
  }
  if (el.dataset.marcar) {
    const [tabla, id, campo] = el.dataset.marcar.split(':');
    await intenta(() => E.motor.cambiar(tabla, Number(id), { [campo]: el.checked }), 'Guardado'); el.blur(); await recargarTras(tabla); return;
  }
  if (el.dataset.cambiarDisp) {
    await intenta(() => E.motor.cambiarDispositivo(E.disp, { [el.dataset.cambiarDisp]: el.value.trim() || null }), 'Guardado'); el.blur(); await recargarTras('dispositivos'); return;
  }
  if (el.dataset.perfil) {
    const [id, campo] = el.dataset.perfil.split(':');
    if (campo === 'nombre' && el.value.trim().length < 2) { aviso('El nombre necesita al menos 2 caracteres.', true); return; }
    await intenta(() => E.motor.cambiarPerfil(id, { [campo]: el.value.trim() }), 'Usuario actualizado'); el.blur(); await recargarTras('perfiles'); return;
  }
  if (el.dataset.perfilActivo) {
    await intenta(() => E.motor.cambiarPerfil(el.dataset.perfilActivo, { activo: el.checked }), el.checked ? 'Cuenta activada' : 'Cuenta desactivada'); el.blur(); await recargarTras('perfiles');
  }
});

document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('button, a'); if (!t) return;
  const ds = t.dataset;
  if (ds.capa) { const c = ds.capa; E.visibles[c] = !E.visibles[c]; t.setAttribute('aria-pressed', E.visibles[c]); if (E.mapa) E.visibles[c] ? E.capas[c].addTo(E.mapa) : E.capas[c].remove(); return; }
  if (ds.dibujar) { const clase = ds.dibujar; E.modo = E.modo?.clase === clase ? null : { tipo: 'dibujo', clase, simbolo: SIMBOLOS[clase][0], puntos: [], nombre: '' }; aplicarModo(); return; }
  if ('marcarNueva' in ds) { E.modo = E.modo?.tipo === 'nueva' ? null : { tipo: 'nueva' }; aplicarModo(); return; }
  if ('cancelarModo' in ds) { E.modo = null; aplicarModo(); return; }
  if ('deshacer' in ds) { E.modo?.puntos.pop(); aplicarModo(); return; }
  if (t.id === 'encuadrar') { encuadrar(); return; }
  if (ds.sel) { seleccionar(Number(ds.sel)); return; }
  if ('cerrarDetalle' in ds) { E.sel = null; pintar(true); return; }
  if (ds.situar) {
    const [tabla, id] = ds.situar.split(':');
    E.modo = { tipo: 'situar', tabla, id: Number(id) };
    if (!document.getElementById('mapa')) { ev.preventDefault(); location.hash = '#mapa'; } else aplicarModo();
    return;
  }
  if (ds.ir) {
    const [tabla, id] = ds.ir.split(':'); const x = porId(tabla, id);
    if (x?.lat != null && E.mapa) { E.mapa.flyTo([x.lat, x.lng], Math.max(E.mapa.getZoom(), 17), { duration: 0.6 }); }
    else location.hash = `#${tabla}`;
    return;
  }
  if (ds.asignar) {
    const [inc, rec] = ds.asignar.split(':').map(Number);
    t.disabled = true;
    if (await intenta(() => E.motor.crear('asignaciones', { dispositivo_id: E.disp, incidencia_id: inc, recurso_id: rec }), `${porId('recursos', rec)?.indicativo} asignado`)) await recargarTras('asignaciones', 'recursos', 'incidencias');
    else t.disabled = false;
    return;
  }
  if (ds.cerrarInc) { await cerrarIncidencia(Number(ds.cerrarInc)); return; }
  if (ds.reabrirInc) { if (await intenta(() => E.motor.cambiar('incidencias', Number(ds.reabrirInc), { estado: 'Abierta' }), 'Incidencia reabierta')) await recargarTras('incidencias'); return; }
  if (ds.visibleSitac) { const [id, v] = ds.visibleSitac.split(':').map(Number); await intenta(() => E.motor.cambiar('sitac', id, { visible: !!v }), v ? 'Mostrado en el mapa' : 'Retirado del mapa'); E.mapa?.closePopup(); await recargarTras('sitac'); return; }
  if (ds.filtroInc) { E.filtroInc = ds.filtroInc; pintar(); return; }
  if (ds.filtroRec) { E.filtroRec = ds.filtroRec; pintar(true); return; }
  if (ds.nivel != null && t.matches('[data-nivel]')) {
    const n = Number(ds.nivel); const dsp = dispActual(); if (!dsp || dsp.nivel === n) return;
    if (!confirm(`¿Cambiar a ${NIVELES[n][1]}? Quedará registrado en la bitácora.`)) return;
    if (await intenta(() => E.motor.cambiarDispositivo(E.disp, { nivel: n }), `${NIVELES[n][1]} activada`)) await recargarTras('dispositivos');
    return;
  }
  if (ds.emitir) { if (await intenta(() => E.motor.cambiar('comunicados', Number(ds.emitir), { estado: 'Emitido' }), 'Comunicado marcado como emitido')) await recargarTras('comunicados'); return; }
  if (ds.copiar) { const c = porId('comunicados', ds.copiar); try { await navigator.clipboard.writeText(`${c.asunto}\n\n${c.texto}`); aviso('Texto copiado'); } catch { aviso('No se pudo copiar. Selecciona el texto a mano.', true); } return; }
  if (ds.altaSitu) { if (await intenta(() => E.motor.cambiar('asistencias', Number(ds.altaSitu), { destino: 'Alta in situ' }), 'Alta in situ registrada')) await recargarTras('asistencias'); return; }
  if (ds.dispActivo) {
    const [id, activo] = ds.dispActivo.split(':').map(Number);
    if (!activo && !confirm('¿Cerrar el dispositivo? Las unidades móviles dejarán de verlo.')) return;
    await intenta(() => E.motor.cambiarDispositivo(id, activo ? { activo: true, fin: null } : { activo: false, fin: new Date().toISOString() }), activo ? 'Dispositivo reabierto' : 'Dispositivo cerrado');
    await recargarTras('dispositivos'); return;
  }
  if (t.id === 'reiniciar-demo') { E.motor.reiniciar(); localStorage.removeItem('panel-disp'); E.sel = null; await cargarTodo(); suscribir(); E.vistaMapa = {}; aviso('Datos de demostración reiniciados'); document.getElementById('principal').dataset.vista = ''; pintar(); }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (E.modo) { E.modo = null; aplicarModo(); return; }
    if (E.sel && vistaActual() === 'sala' && !ev.target.closest('input, select, textarea')) { E.sel = null; pintar(true); }
    return;
  }
  // N: nueva incidencia (fuera de los campos de texto)
  if ((ev.key === 'n' || ev.key === 'N') && !ev.ctrlKey && !ev.metaKey && !ev.altKey && E.usuario && puedeEditar() && !ev.target.closest('input, select, textarea, [contenteditable]')) {
    ev.preventDefault();
    if (vistaActual() !== 'sala') { location.hash = '#sala'; setTimeout(() => document.querySelector('#f-nueva [name=lugar]')?.focus(), 60); }
    else document.querySelector('#f-nueva [name=lugar]')?.focus();
  }
});
addEventListener('hashchange', () => { if (E.usuario && E.usuario.rol !== 'unidad') { pintar(); document.getElementById('principal')?.focus({ preventScroll: true }); } });

// ---------------------------------------------------------------- inicio
(async () => {
  document.title = config.entidad ? `${config.nombre} · ${config.entidad}` : config.nombre;
  try {
    E.motor = await crearMotor();
    if (ENLACE.tipo || ENLACE.error) history.replaceState(null, '', location.pathname);
    if (ENLACE.error) return pantallaAcceso(ENLACE.error === 'otp_expired' ? 'El enlace ha caducado o ya se usó. Pide uno nuevo con «¿Has olvidado la contraseña?».' : 'El enlace no es válido. Pide uno nuevo con «¿Has olvidado la contraseña?».');
    if ((ENLACE.tipo === 'invite' || ENLACE.tipo === 'recovery') && await E.motor.haySesion()) return pantallaClave(ENLACE.tipo);
    E.usuario = await E.motor.sesion();
  } catch (e) { E.usuario = null; if (E.motor) return pantallaAcceso(e.message); $app.innerHTML = `<p class="vacio">No se pudo iniciar el panel: ${esc(e.message)}</p>`; return; }
  if (E.usuario) await arrancar(); else pantallaAcceso();
})();
