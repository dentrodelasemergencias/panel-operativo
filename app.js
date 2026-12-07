// Panel operativo · aplicación (sin dependencias salvo Leaflet para el mapa)
import { config } from './config.js';
import { crearMotor, TABLAS, FLOTA } from './datos.js';

const $app = document.getElementById('app');
// Enlace que llega por correo (invitación o recuperación de contraseña). Se lee antes de que nada toque el ancla.
const ENLACE = (() => {
  const h = new URLSearchParams(location.hash.slice(1));
  const q = new URLSearchParams(location.search);
  return { tipo: h.get('type') || q.get('type'), error: h.get('error_code') || q.get('error_code') };
})();
const E = {
  motor: null, usuario: null, dispositivos: [], disp: null,
  d: { recursos: [], incidencias: [], asistencias: [], sitac: [], bitacora: [], vehiculos: [], repostajes: [] },
  mapa: null, capas: null, vistaMapa: null, modo: null, temp: null, filtroInc: 'abiertas', visibles: { recursos: true, incidencias: true, sitac: true },
  desconectar: null,
};

// ---------------------------------------------------------------- utilidades
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtHora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
const fmtFecha = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Madrid' });
const fmtNum = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const hora = (iso) => (iso ? fmtHora.format(new Date(iso)) : '—');
const fecha = (iso) => (iso ? fmtFecha.format(new Date(iso)) : '—');
const minutos = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
const hace = (iso) => { const m = minutos(iso); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const est = (s) => `<span class="estado e-${esc(String(s).replace(/ /g, '-'))}">${esc(s)}</span>`;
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

const L_TIPOS_REC = ['SVB', 'SVA', 'SVAE', 'Equipo a pie', 'Moto', 'PMA', 'Puesto sanitario', 'Logística', 'Otro'];
const L_EST_REC = ['Disponible', 'Asignado', 'En lugar', 'Traslado', 'Fuera de servicio'];
const L_TIPOS_INC = ['Sanitaria', 'Seguridad', 'Extravío', 'Incendio', 'Logística', 'Información', 'Otra'];
const L_EST_INC = ['Abierta', 'En curso', 'Cerrada'];
const L_COLORES = ['Rojo', 'Amarillo', 'Verde', 'Negro'];
const L_DESTINOS = ['Pendiente', 'Alta in situ', 'Traslado', 'Rechaza asistencia', 'Exitus'];
const L_TIPOS_VEH = ['SVB', 'SVA', 'SVAE', 'Transporte programado', 'Vehículo de intervención', 'Logística', 'Otro'];
const L_EST_VEH = ['Operativo', 'En servicio', 'En taller', 'Baja'];
const SIMBOLOS = {
  Punto: ['PMA', 'CECOP', 'Acceso', 'Punto de encuentro', 'Helisuperficie', 'Hospital', 'Peligro', 'Corte de vía', 'Punto'],
  Zona: ['Zona caliente', 'Zona templada', 'Zona fría', 'Perímetro'],
  Línea: ['Itinerario de evacuación', 'Perímetro'],
};
const ABREV = { PMA: 'PMA', CECOP: 'CECOP', Acceso: 'ACC', 'Punto de encuentro': 'PE', Helisuperficie: 'H', Hospital: 'HOSP', Peligro: '!', 'Corte de vía': 'CORTE', Punto: '•' };
const COLOR_ZONA = { 'Zona caliente': '#EF4E4E', 'Zona templada': '#F2A33A', 'Zona fría': '#2BB673', Perímetro: '#FF6B00', 'Itinerario de evacuación': '#3D7BFF' };

function aviso(texto, error = false) {
  const el = document.createElement('div');
  el.className = `aviso${error ? ' aviso--error' : ''}`;
  el.textContent = texto;
  document.getElementById('avisos').append(el);
  setTimeout(() => { el.dataset.sale = ''; setTimeout(() => el.remove(), 320); }, error ? 6000 : 3200);
}
async function intenta(fn, ok) {
  try { const r = await fn(); if (ok) aviso(ok); return r; } catch (e) { aviso(e.message || String(e), true); return null; }
}

const LOGO = `<span class="logo"><img src="marca/DDE_isotipo_192.png" width="26" height="26" alt="" /></span>`;

// ---------------------------------------------------------------- acceso
function pantallaAcceso(error = '') {
  const demo = E.motor.demo;
  $app.innerHTML = `
  <main id="principal" class="acceso">
    <form class="acceso__caja" id="f-acceso" novalidate>
      <div class="acceso__logo"><img src="marca/DDE_logo_360.png" srcset="marca/DDE_logo_540.png 1.5x" width="240" height="56" alt="${esc(config.entidad || 'Panel operativo')}" /></div>
      <div class="acceso__marca"><h1>${esc(config.nombre)}</h1><p>Acceso restringido al personal autorizado</p></div>
      <label class="campo"><span>Correo</span><input name="email" type="email" autocomplete="username" required spellcheck="false" placeholder="nombre@entidad.es" /></label>
      <label class="campo"><span>Contraseña</span><input name="clave" type="password" autocomplete="current-password" required /></label>
      <p class="acceso__error" id="acceso-error" role="alert">${esc(error)}</p>
      <button class="btn btn--prim" type="submit">Entrar</button>
      ${demo ? '' : '<button class="enlace" type="button" id="olvido">¿Has olvidado la contraseña?</button>'}
      ${demo ? `<div class="demo-nota"><strong>Modo demostración</strong>Datos ficticios guardados solo en este navegador. Contraseña de las tres cuentas: <code>demo1234</code>
        <div class="fila">${E.motor.usuariosDemo.map((u) => `<button type="button" class="btn btn--peq" data-demo="${esc(u.email)}">Entrar como ${esc(u.rol)}</button>`).join('')}</div></div>` : ''}
      ${config.web ? `<p class="acceso__pie"><a href="${esc(config.web)}">Volver a la web</a><a href="${esc(config.web)}privacidad/">Privacidad</a><a href="${esc(config.web)}aviso-legal/">Aviso legal</a></p>` : ''}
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
      <div class="acceso__logo"><img src="marca/DDE_logo_360.png" srcset="marca/DDE_logo_540.png 1.5x" width="240" height="56" alt="${esc(config.entidad || 'Panel operativo')}" /></div>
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

// ---------------------------------------------------------------- carga de datos
async function cargarTodo() {
  E.dispositivos = await E.motor.dispositivos();
  const guardado = Number(localStorage.getItem('panel-disp')) || null;
  const activos = E.dispositivos.filter((x) => x.activo);
  E.disp = (E.dispositivos.find((x) => x.id === guardado) || activos[0] || E.dispositivos[0])?.id ?? null;
  await Promise.all([...TABLAS.map(recargar), ...FLOTA.map(recargar)]);
}
async function recargar(t) {
  if (FLOTA.includes(t)) { E.d[t] = await E.motor.flota(t); return; }
  E.d[t] = E.disp ? await E.motor.listar(t, E.disp) : [];
}
function suscribir() {
  E.desconectar?.();
  if (!E.disp) return;
  E.desconectar = E.motor.alCambiar(E.disp, async (t, estado) => {
    if (estado) { const c = document.getElementById('conexion'); if (c) { const ok = estado === 'SUBSCRIBED'; c.dataset.estado = ok ? 'ok' : 'mal'; c.lastChild.textContent = ok ? 'En directo' : 'Reconectando…'; } return; }
    if (t === 'todas') await Promise.all([...TABLAS, ...FLOTA].map(recargar)); else if (t) { await recargar(t); if (t !== 'bitacora') await recargar('bitacora'); }
    pintar(true);
  });
}

async function arrancar() {
  await cargarTodo();
  suscribir();
  if (!location.hash) location.hash = '#operaciones';
  pintar();
}

// ---------------------------------------------------------------- estructura
const VISTAS = [
  ['operaciones', 'Operaciones · SITAC'], ['recursos', 'Recursos'], ['incidencias', 'Incidencias'], ['asistencias', 'Asistencias'], ['bitacora', 'Bitácora'],
  null, ['flota', 'Flota'], ['dispositivos', 'Dispositivos'],
];
const vistaActual = () => (location.hash.slice(1) || 'operaciones').split('?')[0];

function pintar(soloDatos = false) {
  if (!E.usuario) return;
  const v = vistaActual();
  if (!document.querySelector('.consola')) pintarConsola();
  actualizarMenu();
  const main = document.getElementById('principal');
  if (v === 'operaciones') {
    if (soloDatos && E.mapa && main.querySelector('#mapa')) { pintarLadoOps(); actualizarMapa(); return; }
    main.innerHTML = vistaOps(); montarMapa(); pintarLadoOps();
    return;
  }
  // Para no perder lo que se está escribiendo: si hay un campo con foco en un formulario, solo se repintan las tablas
  const enFormulario = soloDatos && document.activeElement?.closest('form');
  if (enFormulario) { const t = main.querySelector('[data-tabla-cont]'); if (t) { t.innerHTML = cuerpoTabla(v); return; } }
  desmontarMapa();
  main.innerHTML = ({ recursos: vistaRecursos, incidencias: vistaIncidencias, asistencias: vistaAsistencias, bitacora: vistaBitacora, flota: vistaFlota, dispositivos: vistaDispositivos }[v] || vistaOps)();
}

function pintarConsola() {
  const u = E.usuario;
  $app.innerHTML = `
  <div class="consola">
    <header class="barra">
      <div class="barra__marca">${LOGO}<div>${esc(config.nombre)}<small>${esc(config.entidad || '')}</small></div></div>
      <label class="barra__disp"><span class="oculto">Dispositivo activo</span><select id="sel-disp" aria-label="Dispositivo activo"></select></label>
      ${E.motor.demo ? '<span class="etiqueta-demo" title="Datos ficticios guardados en este navegador">Demostración</span>' : ''}
      <span class="barra__esp"></span>
      <span class="conexion" id="conexion" data-estado="ok"><span>En directo</span></span>
      <time class="reloj tabular" id="reloj" aria-label="Hora actual"></time>
      <div class="usuario">${esc(u.nombre)}<small>${esc(u.rol)}</small></div>
      <button class="btn btn--peq" id="salir" type="button">Salir</button>
    </header>
    <nav class="menu" aria-label="Secciones" id="menu"></nav>
    <main id="principal" tabindex="-1"></main>
  </div>`;
  document.getElementById('salir').addEventListener('click', async () => { E.desconectar?.(); await E.motor.salir(); E.usuario = null; desmontarMapa(); location.hash = ''; pantallaAcceso(); });
  const sel = document.getElementById('sel-disp');
  sel.addEventListener('change', async () => {
    E.disp = Number(sel.value); localStorage.setItem('panel-disp', E.disp);
    E.vistaMapa = null; await Promise.all(TABLAS.map(recargar)); suscribir(); desmontarMapa(); pintar();
  });
  const tic = () => { const r = document.getElementById('reloj'); if (r) r.textContent = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Madrid' }).format(new Date()); };
  tic(); clearInterval(E.reloj); E.reloj = setInterval(tic, 1000);
}

function actualizarMenu() {
  const v = vistaActual();
  const abiertas = E.d.incidencias.filter((i) => i.estado !== 'Cerrada').length;
  const avisosFlota = E.d.vehiculos.filter((x) => x.estado !== 'Baja' && [x.itv, x.seguro].some((f) => f && diasHasta(f) < 0)).length;
  const cuentas = { incidencias: [abiertas, abiertas > 0], recursos: [E.d.recursos.filter((r) => r.estado === 'Disponible').length, false], asistencias: [E.d.asistencias.length, false], flota: [avisosFlota, avisosFlota > 0] };
  document.getElementById('menu').innerHTML = VISTAS.map((x) => {
    if (!x) return '<hr />';
    const [id, t] = x;
    if (id === 'dispositivos' && !esCoord()) return '';
    const c = cuentas[id];
    return `<a href="#${id}"${id === v ? ' aria-current="page"' : ''}><span>${t}</span>${c && (c[0] || id === 'incidencias') ? `<span class="cuenta tabular${c[1] ? ' cuenta--alerta' : ''}">${c[0]}</span>` : ''}</a>`;
  }).join('') + `<div class="menu__pie">${E.motor.demo ? 'Datos ficticios. ' : ''}Sin filiaciones: pacientes solo por tarjeta de triaje.</div>`;
  const sel = document.getElementById('sel-disp');
  sel.innerHTML = E.dispositivos.length ? opciones(E.dispositivos.map((x) => [x.id, `${x.nombre}${x.activo ? '' : ' (cerrado)'}`]), E.disp) : '<option>Sin dispositivos</option>';
}

// ---------------------------------------------------------------- Operaciones · SITAC
function vistaOps() {
  if (!E.disp) return `<div class="vista"><div class="caja vacio">No hay ningún dispositivo. ${esCoord() ? '<a href="#dispositivos">Crea el primero</a>.' : 'Pide al coordinador que cree uno.'}</div></div>`;
  return `
  <div class="ops">
    <section class="mapa-zona" aria-label="Mapa de situación táctica">
      <div id="mapa" role="application" aria-label="Mapa SITAC"></div>
      <div class="herramientas">
        <div class="grupo-h" role="group" aria-label="Capas">
          ${['recursos', 'incidencias', 'sitac'].map((c) => `<button class="btn btn--peq" type="button" data-capa="${c}" aria-pressed="${E.visibles[c]}">${{ recursos: 'Recursos', incidencias: 'Incidencias', sitac: 'SITAC' }[c]}</button>`).join('')}
        </div>
        ${puedeEditar() ? `<div class="grupo-h" role="group" aria-label="Dibujar en el SITAC">
          <button class="btn btn--peq" type="button" data-dibujar="Punto">+ Símbolo</button>
          <button class="btn btn--peq" type="button" data-dibujar="Zona">+ Zona</button>
          <button class="btn btn--peq" type="button" data-dibujar="Línea">+ Línea</button>
        </div>` : ''}
        <div class="grupo-h"><button class="btn btn--peq" type="button" id="encuadrar">Encuadrar</button></div>
      </div>
      <div id="dibujo"></div>
    </section>
    <aside class="ops__lado" id="ops-lado" aria-label="Resumen operativo"></aside>
  </div>`;
}

function pintarLadoOps() {
  const lado = document.getElementById('ops-lado'); if (!lado) return;
  const r = E.d.recursos, inc = E.d.incidencias, a = E.d.asistencias;
  const abiertas = inc.filter((i) => i.estado !== 'Cerrada').sort((x, y) => x.prioridad - y.prioridad || x.hora.localeCompare(y.hora));
  const disp = r.filter((x) => x.estado === 'Disponible').length;
  const trasl = a.filter((x) => x.destino === 'Traslado').length;
  lado.innerHTML = `
    <div class="kpis">
      <div class="kpi"><b class="tabular">${abiertas.length}</b><span>Incidencias activas</span></div>
      <div class="kpi"><b class="tabular">${disp}<small class="tenue"> / ${r.length}</small></b><span>Recursos disponibles</span></div>
      <div class="kpi"><b class="tabular">${a.length}</b><span>Asistencias</span></div>
      <div class="kpi"><b class="tabular">${trasl}</b><span>Traslados</span></div>
    </div>
    <div class="caja"><div class="caja__cab"><h3>Triaje</h3><a class="tenue" href="#asistencias">Ver</a></div><div class="caja__cuerpo triaje">
      ${L_COLORES.map((c) => `<div class="t-${c}"><b class="tabular">${a.filter((x) => x.color === c).length}</b><small>${c}</small></div>`).join('')}
    </div></div>
    <div class="caja"><div class="caja__cab"><h3>Incidencias activas</h3><a class="tenue" href="#incidencias">Gestionar</a></div>
      ${abiertas.length ? `<ul class="lista">${abiertas.map((i) => `<li><button class="fila" type="button" data-ir="incidencias:${i.id}">
        <span class="lin">${prio(i.prioridad)}<strong class="crece">${esc(i.tipo)} · ${esc(i.lugar)}</strong><span class="tenue tabular">${hace(i.hora)}</span></span>
        <span class="lin">${est(i.estado)}<span class="tenue crece">${i.recurso_id ? esc(porId('recursos', i.recurso_id)?.indicativo || '') : 'Sin recurso'}</span>${i.lat == null ? '<span class="tenue">sin posición</span>' : ''}</span>
      </button>${puedeEditar() && i.lat == null ? `<button class="btn btn--peq" type="button" data-situar="incidencias:${i.id}">Situar en el mapa</button>` : ''}</li>`).join('')}</ul>` : '<p class="vacio">Sin incidencias activas.</p>'}
    </div>
    <div class="caja"><div class="caja__cab"><h3>Recursos</h3><a class="tenue" href="#recursos">Gestionar</a></div>
      <ul class="lista">${r.map((x) => `<li>
        <div class="lin"><button class="fila crece" type="button" data-ir="recursos:${x.id}"><strong>${esc(x.indicativo)}</strong> <span class="tenue">${esc(x.tipo)} · ${esc(x.ubicacion || 'sin ubicación')}</span></button>
        <select class="mini" data-cambiar="recursos:${x.id}:estado" aria-label="Estado de ${esc(x.indicativo)}"${dis()}>${opciones(L_EST_REC, x.estado)}</select></div>
        ${puedeEditar() ? `<div class="lin"><button class="btn btn--peq" type="button" data-situar="recursos:${x.id}">${x.lat == null ? 'Situar en el mapa' : 'Mover en el mapa'}</button></div>` : ''}
      </li>`).join('') || '<li class="vacio">Sin recursos.</li>'}</ul>
    </div>`;
}

function montarMapa() {
  desmontarMapa();
  const el = document.getElementById('mapa'); if (!el || !window.L) return;
  E.mapa = L.map(el, { zoomControl: true, attributionControl: true, preferCanvas: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(E.mapa);
  E.capas = { recursos: L.layerGroup(), incidencias: L.layerGroup(), sitac: L.layerGroup(), temp: L.layerGroup().addTo(E.mapa) };
  for (const c of ['sitac', 'incidencias', 'recursos']) if (E.visibles[c]) E.capas[c].addTo(E.mapa);
  if (E.vistaMapa) E.mapa.setView(E.vistaMapa.c, E.vistaMapa.z); else encuadrar();
  E.mapa.on('moveend', () => { E.vistaMapa = { c: E.mapa.getCenter(), z: E.mapa.getZoom() }; });
  E.mapa.on('click', clicMapa);
  E.mapa.on('dblclick', (ev) => { if (E.modo?.tipo === 'dibujo' && E.modo.clase !== 'Punto') { L.DomEvent.stop(ev); terminarDibujo(); } });
  actualizarMapa();
  if (E.modo) aplicarModo();
}
function desmontarMapa() { if (E.mapa) { E.mapa.remove(); E.mapa = null; } }
function encuadrar() {
  if (!E.mapa) return;
  const pts = [...E.d.recursos, ...E.d.incidencias].filter((x) => x.lat != null).map((x) => [x.lat, x.lng]);
  E.d.sitac.filter((s) => s.visible).forEach((s) => L.geoJSON(s.geometria).getBounds().isValid() && pts.push(...[L.geoJSON(s.geometria).getBounds()].flatMap((b) => [b.getSouthWest(), b.getNorthEast()])));
  if (pts.length) E.mapa.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 17 }); else E.mapa.setView([40.2, -3.7], 6);
}
const icono = (html) => L.divIcon({ className: '', html, iconSize: null });
// Mientras se sitúa o se dibuja, un clic sobre cualquier elemento del mapa cuenta como posición
const capturar = (capa) => capa.on('click', (ev) => { if (E.modo) { L.DomEvent.stop(ev); E.mapa.closePopup(); clicMapa(ev); } });
function actualizarMapa() {
  if (!E.mapa) return;
  Object.entries(E.capas).forEach(([k, g]) => k !== 'temp' && g.clearLayers());
  for (const s of E.d.sitac.filter((x) => x.visible)) {
    const pop = `<strong>${esc(s.nombre || s.simbolo)}</strong><br><span class="tenue">${esc(s.simbolo)}</span>${puedeEditar() ? `<br><button class="btn btn--peq" data-ocultar-sitac="${s.id}" type="button" style="margin-top:6px">Retirar del mapa</button>` : ''}`;
    if (s.geometria.type === 'Point') {
      const [lng, lat] = s.geometria.coordinates;
      capturar(L.marker([lat, lng], { icon: icono(`<span class="mk mk--sit" data-s="${esc(s.simbolo)}" title="${esc(s.nombre || s.simbolo)}">${esc(ABREV[s.simbolo] || '•')}</span>`), keyboard: true, title: s.nombre || s.simbolo }).bindPopup(pop)).addTo(E.capas.sitac);
    } else {
      const color = COLOR_ZONA[s.simbolo] || '#FF6B00';
      L.geoJSON(s.geometria, { style: { color, weight: s.geometria.type === 'LineString' ? 4 : 2, dashArray: s.simbolo === 'Perímetro' ? '8 6' : null, fillColor: color, fillOpacity: s.simbolo === 'Perímetro' ? 0.04 : 0.18 } }).bindPopup(pop).eachLayer(capturar).addTo(E.capas.sitac);
    }
  }
  for (const i of E.d.incidencias.filter((x) => x.lat != null && x.estado !== 'Cerrada')) {
    capturar(L.marker([i.lat, i.lng], { icon: icono(`<span class="mk mk--inc p${i.prioridad}"><span>${i.prioridad}</span></span>`), title: `${i.tipo} · ${i.lugar}`, zIndexOffset: 500 }))
      .bindPopup(`${prio(i.prioridad)} <strong>${esc(i.tipo)}</strong> · ${est(i.estado)}<br>${esc(i.lugar)}<br><span class="tenue">${hora(i.hora)} · hace ${hace(i.hora)}</span>${i.descripcion ? `<br>${esc(i.descripcion)}` : ''}<br>Recurso: ${esc(porId('recursos', i.recurso_id)?.indicativo || 'sin asignar')}`)
      .addTo(E.capas.incidencias);
  }
  for (const r of E.d.recursos.filter((x) => x.lat != null)) {
    capturar(L.marker([r.lat, r.lng], { icon: icono(`<span class="mk mk--rec" data-estado="${esc(r.estado)}">${esc(r.indicativo)}</span>`), title: `${r.indicativo} · ${r.estado}`, zIndexOffset: 1000 }))
      .bindPopup(`<strong>${esc(r.indicativo)}</strong> · ${esc(r.tipo)}<br>${est(r.estado)}<br>${esc(r.ubicacion || '')}${r.dotacion ? `<br><span class="tenue">${esc(r.dotacion)}</span>` : ''}${r.canal ? `<br><span class="tenue">${esc(r.canal)}</span>` : ''}`)
      .addTo(E.capas.recursos);
  }
}

// Modos: situar un recurso o incidencia, o dibujar en el SITAC
function aplicarModo() {
  const panel = document.getElementById('dibujo');
  if (!panel) return;
  E.mapa?.getContainer().classList.toggle('mapa-situando', !!E.modo);
  E.capas?.temp.clearLayers();
  document.querySelectorAll('[data-dibujar]').forEach((b) => b.setAttribute('aria-pressed', String(E.modo?.tipo === 'dibujo' && E.modo.clase === b.dataset.dibujar)));
  if (!E.modo) { panel.innerHTML = ''; return; }
  if (E.modo.tipo === 'situar') {
    const x = porId(E.modo.tabla, E.modo.id);
    panel.innerHTML = `<div class="dibujo-panel" role="dialog" aria-label="Situar en el mapa"><p>Haz clic en el mapa para situar <strong>${esc(x?.indicativo || `${x?.tipo} · ${x?.lugar}`)}</strong>.</p><div class="lin"><button class="btn btn--peq" type="button" data-cancelar-modo>Cancelar</button></div></div>`;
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
    <label class="campo"><span>Nombre</span><input name="nombre" maxlength="80" value="${esc(m.nombre || '')}" placeholder="Ej.: PMA Plaza de Armas" /></label>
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
  if (E.modo.tipo === 'situar') {
    const { tabla, id } = E.modo; E.modo = null; aplicarModo();
    await intenta(() => E.motor.cambiar(tabla, id, { lat: +lat.toFixed(6), lng: +lng.toFixed(6) }), 'Posición guardada');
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
  if (r) { E.modo = null; aplicarModo(); }
}

// ---------------------------------------------------------------- Recursos
function vistaRecursos() {
  return `<div class="vista">
    <div class="cabeza"><h2>Recursos del dispositivo</h2><span class="tenue">${E.d.recursos.length} recursos · ${E.d.recursos.filter((r) => r.estado === 'Disponible').length} disponibles</span></div>
    ${puedeEditar() ? `<form class="caja caja__cuerpo form" data-form="recursos">
      <label class="campo"><span>Indicativo</span><input name="indicativo" required maxlength="30" placeholder="SVB-3" /></label>
      <label class="campo"><span>Tipo</span><select name="tipo">${opciones(L_TIPOS_REC, 'SVB')}</select></label>
      <label class="campo"><span>Ubicación</span><input name="ubicacion" maxlength="120" placeholder="Base, tramo, calle…" /></label>
      <label class="campo"><span>Dotación</span><input name="dotacion" maxlength="200" placeholder="2 TES" /></label>
      <label class="campo"><span>Canal</span><input name="canal" maxlength="40" placeholder="Canal 1" /></label>
      <label class="campo"><span>Vehículo</span><select name="vehiculo_id">${opciones(E.d.vehiculos.filter((v) => v.estado !== 'Baja').map((v) => [v.id, `${v.indicativo} · ${v.matricula || v.tipo}`]), '', 'Sin vehículo')}</select></label>
      <div class="acciones"><button class="btn btn--prim" type="submit">Añadir recurso</button></div>
    </form>` : ''}
    <div class="caja tabla-env" data-tabla-cont>${cuerpoTabla('recursos')}</div>
  </div>`;
}
function tablaRecursos() {
  if (!E.d.recursos.length) return '<p class="vacio">Sin recursos en este dispositivo.</p>';
  return `<table><thead><tr><th>Indicativo</th><th>Tipo</th><th>Estado</th><th>Ubicación</th><th>Dotación</th><th>Canal</th><th>Vehículo</th><th>Mapa</th><th>Actualizado</th></tr></thead><tbody>
  ${E.d.recursos.map((r) => `<tr data-id="${r.id}"><td><strong>${esc(r.indicativo)}</strong></td><td>${esc(r.tipo)}</td>
    <td><select class="mini" data-cambiar="recursos:${r.id}:estado" aria-label="Estado de ${esc(r.indicativo)}"${dis()}>${opciones(L_EST_REC, r.estado)}</select></td>
    <td><input class="mini" style="min-width:150px" value="${esc(r.ubicacion || '')}" data-cambiar="recursos:${r.id}:ubicacion" aria-label="Ubicación de ${esc(r.indicativo)}" maxlength="120"${dis()} /></td>
    <td>${esc(r.dotacion || '')}</td><td>${esc(r.canal || '')}</td>
    <td><select class="mini" data-cambiar="recursos:${r.id}:vehiculo_id" aria-label="Vehículo de ${esc(r.indicativo)}"${dis()}>${opciones(E.d.vehiculos.map((v) => [v.id, v.indicativo]), r.vehiculo_id, '—')}</select></td>
    <td>${r.lat != null ? 'Situado' : '<span class="tenue">Sin situar</span>'}</td><td class="tenue tabular">${hora(r.actualizado)}</td></tr>`).join('')}
  </tbody></table>`;
}

// ---------------------------------------------------------------- Incidencias
function vistaIncidencias() {
  return `<div class="vista">
    <div class="cabeza"><h2>Incidencias</h2>
      <div class="lin" role="group" aria-label="Filtro">${[['abiertas', 'Activas'], ['todas', 'Todas']].map(([v, t]) => `<button class="btn btn--peq" type="button" data-filtro-inc="${v}" aria-pressed="${E.filtroInc === v}">${t}</button>`).join('')}</div></div>
    ${puedeEditar() ? `<form class="caja caja__cuerpo form" data-form="incidencias">
      <label class="campo"><span>Lugar</span><input name="lugar" required maxlength="120" placeholder="Calle, tramo, punto kilométrico…" /></label>
      <label class="campo"><span>Tipo</span><select name="tipo">${opciones(L_TIPOS_INC, 'Sanitaria')}</select></label>
      <label class="campo"><span>Prioridad</span><select name="prioridad">${opciones([[1, '1 · Alta'], [2, '2 · Media'], [3, '3 · Baja']], 2)}</select></label>
      <label class="campo"><span>Recurso</span><select name="recurso_id">${opciones(E.d.recursos.map((r) => [r.id, `${r.indicativo} · ${r.estado}`]), '', 'Sin asignar')}</select></label>
      <label class="campo ancho"><span>Descripción</span><textarea name="descripcion" maxlength="500" placeholder="Qué ocurre. Sin nombres ni datos de salud de personas."></textarea></label>
      <p class="aviso-datos ancho">No escribas nombres, DNI, teléfonos ni datos de salud de personas. Para los pacientes, usa Asistencias con el número de tarjeta de triaje.</p>
      <div class="acciones"><button class="btn btn--prim" type="submit">Abrir incidencia</button></div>
    </form>` : ''}
    <div class="caja tabla-env" data-tabla-cont>${cuerpoTabla('incidencias')}</div>
  </div>`;
}
function tablaIncidencias() {
  const lista = E.d.incidencias.filter((i) => E.filtroInc === 'todas' || i.estado !== 'Cerrada').sort((x, y) => (x.estado === 'Cerrada') - (y.estado === 'Cerrada') || x.prioridad - y.prioridad || y.hora.localeCompare(x.hora));
  if (!lista.length) return `<p class="vacio">${E.filtroInc === 'abiertas' ? 'Sin incidencias activas.' : 'Sin incidencias registradas.'}</p>`;
  const marca = new URLSearchParams(location.hash.split('?')[1]).get('id');
  return `<table><thead><tr><th>Hora</th><th>Prio.</th><th>Tipo</th><th>Lugar</th><th>Descripción</th><th>Recurso</th><th>Estado</th><th>Tiempo</th><th>Mapa</th></tr></thead><tbody>
  ${lista.map((i) => `<tr data-id="${i.id}"${String(i.id) === marca ? ' class="resaltada"' : ''}><td class="tabular">${hora(i.hora)}</td><td>${prio(i.prioridad)}</td><td>${esc(i.tipo)}</td><td>${esc(i.lugar)}</td><td style="max-width:280px">${esc(i.descripcion || '')}</td>
    <td><select class="mini" data-cambiar="incidencias:${i.id}:recurso_id" aria-label="Recurso asignado"${dis()}>${opciones(E.d.recursos.map((r) => [r.id, r.indicativo]), i.recurso_id, 'Sin asignar')}</select></td>
    <td><select class="mini" data-cambiar="incidencias:${i.id}:estado" aria-label="Estado"${dis()}>${opciones(L_EST_INC, i.estado)}</select></td>
    <td class="tabular tenue">${i.estado === 'Cerrada' ? `cerrada ${hora(i.cerrada)}` : hace(i.hora)}</td>
    <td>${i.lat != null ? 'Situada' : puedeEditar() ? `<a class="btn btn--peq" href="#operaciones" data-situar="incidencias:${i.id}">Situar</a>` : '—'}</td></tr>`).join('')}
  </tbody></table>`;
}

// ---------------------------------------------------------------- Asistencias
function vistaAsistencias() {
  const a = E.d.asistencias;
  return `<div class="vista">
    <div class="cabeza"><h2>Asistencias</h2><span class="tenue">Sin filiación: cada paciente se identifica solo por su tarjeta de triaje.</span></div>
    <div class="caja caja__cuerpo triaje" style="max-width:560px">${L_COLORES.map((c) => `<div class="t-${c}"><b class="tabular">${a.filter((x) => x.color === c).length}</b><small>${c}</small></div>`).join('')}</div>
    ${puedeEditar() ? `<form class="caja caja__cuerpo form" data-form="asistencias">
      <label class="campo"><span>N.º de tarjeta</span><input name="tarjeta" required maxlength="20" pattern="[A-Za-z0-9\\-]{1,20}" placeholder="A-0104" autocomplete="off" spellcheck="false" /></label>
      <label class="campo"><span>Color</span><select name="color">${opciones(L_COLORES, 'Verde')}</select></label>
      <label class="campo"><span>Incidencia</span><select name="incidencia_id">${opciones(E.d.incidencias.filter((i) => i.estado !== 'Cerrada').map((i) => [i.id, `${hora(i.hora)} · ${i.tipo} · ${i.lugar}`]), '', 'Sin incidencia')}</select></label>
      <label class="campo"><span>Destino</span><select name="destino">${opciones(L_DESTINOS, 'Pendiente')}</select></label>
      <label class="campo"><span>Hospital</span><input name="hospital" maxlength="80" placeholder="Si hay traslado" /></label>
      <label class="campo"><span>Recurso de traslado</span><select name="recurso_id">${opciones(E.d.recursos.map((r) => [r.id, r.indicativo]), '', '—')}</select></label>
      <div class="acciones"><button class="btn btn--prim" type="submit">Registrar asistencia</button></div>
    </form>` : ''}
    <div class="caja tabla-env" data-tabla-cont>${cuerpoTabla('asistencias')}</div>
  </div>`;
}
function tablaAsistencias() {
  if (!E.d.asistencias.length) return '<p class="vacio">Sin asistencias registradas.</p>';
  return `<table><thead><tr><th>Hora</th><th>Tarjeta</th><th>Color</th><th>Incidencia</th><th>Destino</th><th>Hospital</th><th>Recurso</th></tr></thead><tbody>
  ${E.d.asistencias.map((a) => { const i = porId('incidencias', a.incidencia_id); return `<tr><td class="tabular">${hora(a.hora)}</td><td><strong class="tabular">${esc(a.tarjeta)}</strong></td>
    <td><span class="estado t-${esc(a.color)}">${esc(a.color)}</span></td><td>${i ? `${esc(i.tipo)} · ${esc(i.lugar)}` : '<span class="tenue">—</span>'}</td>
    <td><select class="mini" data-cambiar="asistencias:${a.id}:destino" aria-label="Destino de la tarjeta ${esc(a.tarjeta)}"${dis()}>${opciones(L_DESTINOS, a.destino)}</select></td>
    <td><input class="mini" value="${esc(a.hospital || '')}" data-cambiar="asistencias:${a.id}:hospital" maxlength="80" aria-label="Hospital de la tarjeta ${esc(a.tarjeta)}"${dis()} /></td>
    <td><select class="mini" data-cambiar="asistencias:${a.id}:recurso_id" aria-label="Recurso de traslado"${dis()}>${opciones(E.d.recursos.map((r) => [r.id, r.indicativo]), a.recurso_id, '—')}</select></td></tr>`; }).join('')}
  </tbody></table>`;
}

// ---------------------------------------------------------------- Bitácora
const NOMBRE_TABLA = { dispositivos: 'dispositivo', recursos: 'recurso', incidencias: 'incidencia', asistencias: 'asistencia', sitac: 'SITAC', vehiculos: 'vehículo', repostajes: 'repostaje' };
function describir(b) {
  const d = b.detalle || {};
  const ref = b.tabla === 'recursos' ? porId('recursos', b.registro_id)?.indicativo || d.indicativo
    : b.tabla === 'asistencias' ? `tarjeta ${porId('asistencias', b.registro_id)?.tarjeta || d.tarjeta || ''}`
      : b.tabla === 'incidencias' ? `${d.tipo || porId('incidencias', b.registro_id)?.tipo || ''} en ${d.lugar || porId('incidencias', b.registro_id)?.lugar || ''}`
        : d.nombre || d.simbolo || '';
  const cambios = b.accion === 'Cambio' ? Object.entries(d).filter(([k]) => !['cerrada', 'actualizado'].includes(k)).map(([k, v]) => {
    if (k === 'recurso_id') return `recurso → ${porId('recursos', v)?.indicativo || 'ninguno'}`;
    if (k === 'vehiculo_id') return `vehículo → ${porId('vehiculos', v)?.indicativo || 'ninguno'}`;
    if (k === 'lat' || k === 'lng') return k === 'lat' ? 'situado en el mapa' : '';
    if (k === 'visible') return v ? 'mostrado' : 'retirado del mapa';
    return `${k} → ${typeof v === 'object' ? '…' : v}`;
  }).filter(Boolean).join(', ') : '';
  return `${b.accion === 'Alta' ? 'Alta de' : 'Cambio en'} ${NOMBRE_TABLA[b.tabla] || b.tabla} <strong>${esc(ref)}</strong>${cambios ? `: ${esc(cambios)}` : ''}`;
}
function vistaBitacora() {
  return `<div class="vista"><div class="cabeza"><h2>Bitácora del dispositivo</h2><span class="tenue">Registro automático e inalterable de altas y cambios</span></div>
    <div class="caja" data-tabla-cont>${cuerpoTabla('bitacora')}</div></div>`;
}
function tablaBitacora() {
  if (!E.d.bitacora.length) return '<p class="vacio">Sin movimientos.</p>';
  return `<ul class="lista">${E.d.bitacora.map((b) => `<li><span class="lin"><span class="tabular tenue">${hora(b.hora)}</span><span class="crece" style="white-space:normal">${describir(b)}</span><span class="tenue">${esc(b.usuario_nombre || '')}</span></span></li>`).join('')}</ul>`;
}

// ---------------------------------------------------------------- Flota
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
    <div class="caja tabla-env" data-tabla-cont>${cuerpoTabla('flota')}</div>
    <div class="dos">
      ${puedeEditar() ? `<form class="caja caja__cuerpo form" data-form="repostajes">
        <label class="campo"><span>Vehículo</span><select name="vehiculo_id" required>${opciones(E.d.vehiculos.filter((v) => v.estado !== 'Baja').map((v) => [v.id, v.indicativo]), '', 'Elegir…')}</select></label>
        <label class="campo"><span>Litros</span><input name="litros" type="number" step="0.01" min="0.01" max="499" required inputmode="decimal" /></label>
        <label class="campo"><span>Importe (€)</span><input name="importe" type="number" step="0.01" min="0" inputmode="decimal" /></label>
        <label class="campo"><span>Km</span><input name="km" type="number" min="0" inputmode="numeric" /></label>
        <div class="acciones"><button class="btn btn--prim" type="submit">Registrar repostaje</button></div>
      </form>` : '<div></div>'}
      <div class="caja"><div class="caja__cab"><h3>Repostajes recientes</h3></div>
        ${E.d.repostajes.length ? `<ul class="lista">${E.d.repostajes.slice(0, 12).map((r) => `<li><span class="lin"><span class="tabular tenue">${fecha(r.fecha)} ${hora(r.fecha)}</span><strong class="crece">${esc(porId('vehiculos', r.vehiculo_id)?.indicativo || '')}</strong><span class="tabular">${fmtNum.format(r.litros)} L${r.importe != null ? ` · ${fmtNum.format(r.importe)} €` : ''}${r.km ? ` · ${fmtNum.format(r.km)} km` : ''}</span></span></li>`).join('')}</ul>` : '<p class="vacio">Sin repostajes.</p>'}
      </div>
    </div>
  </div>`;
}
function tablaFlota() {
  if (!E.d.vehiculos.length) return '<p class="vacio">Sin vehículos.</p>';
  return `<table><thead><tr><th>Indicativo</th><th>Matrícula</th><th>Tipo</th><th>Estado</th><th>Km</th><th>ITV</th><th>Seguro</th><th>En dispositivo</th></tr></thead><tbody>
  ${E.d.vehiculos.map((v) => { const r = E.d.recursos.find((x) => String(x.vehiculo_id) === String(v.id)); return `<tr><td><strong>${esc(v.indicativo)}</strong></td><td class="tabular">${esc(v.matricula || '')}</td><td>${esc(v.tipo)}</td>
    <td><select class="mini" data-cambiar="vehiculos:${v.id}:estado" aria-label="Estado de ${esc(v.indicativo)}"${dis(!esCoord())}>${opciones(L_EST_VEH, v.estado)}</select></td>
    <td class="tabular">${v.km != null ? fmtNum.format(v.km) : '—'}</td><td>${fechaAviso(v.itv)}</td><td>${fechaAviso(v.seguro)}</td>
    <td>${r ? `${esc(r.indicativo)} ${est(r.estado)}` : '<span class="tenue">—</span>'}</td></tr>`; }).join('')}
  </tbody></table>`;
}

// ---------------------------------------------------------------- Dispositivos (coordinador)
function vistaDispositivos() {
  return `<div class="vista"><div class="cabeza"><h2>Dispositivos</h2></div>
    ${esCoord() ? `<form class="caja caja__cuerpo form" data-form="dispositivos">
      <label class="campo"><span>Nombre</span><input name="nombre" required minlength="3" maxlength="120" placeholder="Semana Santa 2027 · Procesión del Viernes" /></label>
      <label class="campo"><span>Lugar</span><input name="lugar" maxlength="120" /></label>
      <div class="acciones"><button class="btn btn--prim" type="submit">Crear dispositivo</button></div>
    </form>` : ''}
    <div class="caja tabla-env"><table><thead><tr><th>Nombre</th><th>Lugar</th><th>Inicio</th><th>Estado</th><th></th></tr></thead><tbody>
      ${E.dispositivos.map((x) => `<tr><td><strong>${esc(x.nombre)}</strong></td><td>${esc(x.lugar || '')}</td><td class="tabular">${fecha(x.inicio)} ${hora(x.inicio)}</td><td>${x.activo ? est('Operativo').replace('Operativo', 'Activo') : '<span class="tenue">Cerrado</span>'}</td>
        <td>${esCoord() ? `<button class="btn btn--peq" type="button" data-disp-activo="${x.id}:${x.activo ? 0 : 1}">${x.activo ? 'Cerrar' : 'Reabrir'}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="vacio">Sin dispositivos.</td></tr>'}
    </tbody></table></div>
    ${E.motor.demo ? `<div class="caja caja__cuerpo lin"><span class="crece tenue">Demostración: vuelve al escenario inicial de ejemplo.</span><button class="btn btn--peq" type="button" id="reiniciar-demo">Reiniciar datos de demostración</button></div>` : ''}
  </div>`;
}

const cuerpoTabla = (v) => ({ recursos: tablaRecursos, incidencias: tablaIncidencias, asistencias: tablaAsistencias, bitacora: tablaBitacora, flota: tablaFlota }[v] || (() => ''))();

// ---------------------------------------------------------------- eventos (delegados)
document.addEventListener('submit', async (ev) => {
  const f = ev.target.closest('form[data-form]'); if (!f) return;
  ev.preventDefault();
  const tabla = f.dataset.form;
  const fila = {};
  for (const [k, v] of new FormData(f)) { const t = String(v).trim(); if (t !== '') fila[k] = t; }
  for (const k of ['prioridad', 'recurso_id', 'incidencia_id', 'vehiculo_id', 'km']) if (fila[k] != null) fila[k] = Number(fila[k]);
  for (const k of ['litros', 'importe']) if (fila[k] != null) fila[k] = Number(fila[k]);
  if (tabla === 'asistencias' && !/^[A-Za-z0-9-]{1,20}$/.test(fila.tarjeta || '')) { aviso('El número de tarjeta solo admite letras, números y guiones (sin espacios ni nombres).', true); f.tarjeta.focus(); return; }
  const btn = f.querySelector('button[type=submit]'); const txt = btn.textContent; btn.disabled = true; btn.textContent = 'Guardando…';
  let r;
  if (tabla === 'dispositivos') {
    r = await intenta(() => E.motor.crearDispositivo(fila), 'Dispositivo creado');
    if (r) { E.dispositivos = await E.motor.dispositivos(); E.disp = r.id; localStorage.setItem('panel-disp', r.id); await Promise.all(TABLAS.map(recargar)); suscribir(); }
  } else {
    if (!FLOTA.includes(tabla)) fila.dispositivo_id = E.disp;
    r = await intenta(() => E.motor.crear(tabla, fila), { recursos: 'Recurso añadido', incidencias: 'Incidencia abierta', asistencias: 'Asistencia registrada', vehiculos: 'Vehículo añadido', repostajes: 'Repostaje registrado' }[tabla]);
  }
  btn.disabled = false; btn.textContent = txt;
  if (r) { f.reset(); await recargar(tabla === 'dispositivos' ? 'bitacora' : tabla); await recargar('bitacora'); pintar(); }
});

document.addEventListener('change', async (ev) => {
  const el = ev.target.closest('[data-cambiar]'); if (!el) return;
  const [tabla, id, campo] = el.dataset.cambiar.split(':');
  let valor = el.value.trim();
  valor = ['recurso_id', 'vehiculo_id'].includes(campo) ? (valor ? Number(valor) : null) : valor || null;
  const r = await intenta(() => E.motor.cambiar(tabla, Number(id), { [campo]: valor }), 'Guardado');
  await recargar(tabla); await recargar('bitacora'); if (!r) pintar(true); else pintar(true);
});

document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('button, a'); if (!t) return;
  if (t.dataset.capa) { const c = t.dataset.capa; E.visibles[c] = !E.visibles[c]; t.setAttribute('aria-pressed', E.visibles[c]); if (E.mapa) E.visibles[c] ? E.capas[c].addTo(E.mapa) : E.capas[c].remove(); return; }
  if (t.dataset.dibujar) { const clase = t.dataset.dibujar; E.modo = E.modo?.clase === clase ? null : { tipo: 'dibujo', clase, simbolo: SIMBOLOS[clase][0], puntos: [], nombre: '' }; aplicarModo(); return; }
  if ('cancelarModo' in t.dataset) { E.modo = null; aplicarModo(); return; }
  if ('deshacer' in t.dataset) { E.modo?.puntos.pop(); aplicarModo(); return; }
  if (t.id === 'encuadrar') { encuadrar(); return; }
  if (t.dataset.situar) {
    const [tabla, id] = t.dataset.situar.split(':');
    E.modo = { tipo: 'situar', tabla, id: Number(id) };
    if (vistaActual() !== 'operaciones') { ev.preventDefault(); location.hash = '#operaciones'; } else aplicarModo();
    return;
  }
  if (t.dataset.ir) {
    const [tabla, id] = t.dataset.ir.split(':'); const x = porId(tabla, id);
    if (x?.lat != null && E.mapa) { E.mapa.flyTo([x.lat, x.lng], Math.max(E.mapa.getZoom(), 17), { duration: 0.6 }); }
    else location.hash = `#${tabla}?id=${id}`;
    return;
  }
  if (t.dataset.ocultarSitac) { await intenta(() => E.motor.cambiar('sitac', Number(t.dataset.ocultarSitac), { visible: false }), 'Retirado del mapa'); E.mapa?.closePopup(); await recargar('sitac'); await recargar('bitacora'); pintar(true); return; }
  if (t.dataset.filtroInc) { E.filtroInc = t.dataset.filtroInc; pintar(); return; }
  if (t.dataset.dispActivo) {
    const [id, activo] = t.dataset.dispActivo.split(':').map(Number);
    await intenta(() => E.motor.cambiarDispositivo(id, activo ? { activo: true, fin: null } : { activo: false, fin: new Date().toISOString() }), activo ? 'Dispositivo reabierto' : 'Dispositivo cerrado');
    E.dispositivos = await E.motor.dispositivos(); pintar(); return;
  }
  if (t.id === 'reiniciar-demo') { E.motor.reiniciar(); localStorage.removeItem('panel-disp'); await cargarTodo(); suscribir(); E.vistaMapa = null; aviso('Datos de demostración reiniciados'); pintar(); }
});

document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && E.modo) { E.modo = null; aplicarModo(); } });
addEventListener('hashchange', () => { if (E.usuario) { pintar(); document.getElementById('principal')?.focus({ preventScroll: true }); } });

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
