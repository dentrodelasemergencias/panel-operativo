// Web móvil de las unidades: ver el servicio asignado, cambiar de estado y enviar la posición GPS.
// La cuenta de unidad no lee tablas: todo pasa por las funciones seguras unidad_servicio,
// unidad_estado y unidad_posicion de la base de datos.
import { config } from './config.js';
import { crearMotor, ESTADOS_UNIDAD } from './datos.js';

const $app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtHora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
const hora = (iso) => (iso ? fmtHora.format(new Date(iso)) : '—');
const seg = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
const dur = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const cls = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-');
const CLAVE_GPS = 'panel-unidad-gps';
const M = { motor: null, usuario: null, s: undefined, ultimaInc: null, sondeo: null, gps: { vigilancia: null, ultimo: null, ultimoEnvio: 0, precision: null, error: '', pendiente: null }, bloqueo: null, red: true };

function aviso(texto, error = false) {
  const el = document.createElement('div');
  el.className = `aviso${error ? ' aviso--error' : ''}`;
  el.textContent = texto;
  document.getElementById('avisos').append(el);
  setTimeout(() => { el.dataset.sale = ''; setTimeout(() => el.remove(), 320); }, error ? 6000 : 2600);
}

// ---------------------------------------------------------------- acceso
function pantallaAcceso(error = '') {
  pararTodo();
  $app.innerHTML = `<main class="acceso"><form class="acceso__caja" id="f-acceso" novalidate>
    <div class="acceso__logo"><img src="marca/DDE_logo_360.png" srcset="marca/DDE_logo_540.png 1.5x" width="240" height="56" alt="${esc(config.entidad || 'Panel operativo')}" /></div>
    <div class="acceso__marca"><h1>Acceso de unidades</h1><p>Entra con la cuenta de tu unidad.</p></div>
    <label class="campo"><span>Correo</span><input name="email" type="email" autocomplete="username" required spellcheck="false" /></label>
    <label class="campo"><span>Contraseña</span><input name="clave" type="password" autocomplete="current-password" required /></label>
    <p class="acceso__error" role="alert" id="err">${esc(error)}</p>
    <button class="btn btn--prim btn--grande" type="submit">Entrar</button>
    ${M.motor.demo ? '<div class="demo-nota"><strong>Modo demostración</strong>Cuenta de prueba: unidad@demo.es · contraseña demo1234 (unidad SVB-2).<div class="fila"><button type="button" class="btn btn--peq" id="demo">Entrar como SVB-2</button></div></div>' : ''}
    <p class="acceso__pie"><a href="./">Consola de sala</a></p>
  </form></main>`;
  const f = document.getElementById('f-acceso');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = f.querySelector('[type=submit]'); b.disabled = true; b.textContent = 'Entrando…';
    try { M.usuario = await M.motor.entrar(f.email.value.trim(), f.clave.value); await arrancar(); }
    catch (e) { document.getElementById('err').textContent = e.message; b.disabled = false; b.textContent = 'Entrar'; }
  });
  document.getElementById('demo')?.addEventListener('click', () => { f.email.value = 'unidad@demo.es'; f.clave.value = 'demo1234'; f.requestSubmit(); });
}

async function arrancar() {
  if (M.usuario.rol !== 'unidad') {
    $app.innerHTML = `<main class="acceso"><div class="acceso__caja"><div class="acceso__marca"><h1>Esta página es para unidades</h1><p>Tu cuenta es de personal de sala. Usa la consola.</p></div>
      <a class="btn btn--prim btn--grande" href="./">Abrir la consola</a><button class="btn" type="button" id="salir">Salir</button></div></main>`;
    document.getElementById('salir').addEventListener('click', salir);
    return;
  }
  await refrescar(true);
  clearInterval(M.sondeo); M.sondeo = setInterval(() => refrescar(), 10000);
  if (localStorage.getItem(CLAVE_GPS) === '1') iniciarGps();
}

async function refrescar(primera = false) {
  try {
    M.motor.releer?.();
    const s = await M.motor.rpc('unidad_servicio');
    M.red = true;
    const nueva = s?.incidencia?.id ?? null;
    if (!primera && nueva && nueva !== M.ultimaInc) alertaNuevo(s.incidencia);
    M.ultimaInc = nueva; M.s = s;
  } catch (e) {
    M.red = false;
    if (/sesión|JWT|token/i.test(e.message)) return pantallaAcceso('La sesión ha caducado. Vuelve a entrar.');
  }
  pintar();
}

function alertaNuevo(i) {
  try { navigator.vibrate?.([400, 150, 400, 150, 400]); } catch { /* sin vibración */ }
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach((t) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; g.gain.value = 0.25; o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.22); });
  } catch { /* sin sonido */ }
  aviso(`Nuevo servicio: ${i.tipo} · ${i.lugar}`);
}

// ---------------------------------------------------------------- pantalla principal
function pintar() {
  const s = M.s;
  if (s === null) {
    $app.innerHTML = `<main class="movil"><header class="movil__cab"><strong>Sin recurso vinculado</strong><button class="btn btn--peq" type="button" id="salir">Salir</button></header>
      <div class="movil__vacio"><p>Esta cuenta no está vinculada a ningún recurso de un dispositivo activo.</p><p class="tenue">Pide a la sala que vincule tu cuenta a tu unidad (Consola → Recursos → Cuenta móvil).</p>
      <button class="btn btn--grande" type="button" id="reintentar">Volver a comprobar</button></div></main>`;
    document.getElementById('salir').addEventListener('click', salir);
    document.getElementById('reintentar').addEventListener('click', () => refrescar());
    return;
  }
  if (!s) return;
  const r = s.recurso, i = s.incidencia, a = s.asignacion;
  const destino = i?.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lng}` : null;
  const g = M.gps;
  const gpsTexto = g.vigilancia == null ? 'Posición no compartida' : g.error ? g.error : g.ultimo ? `Enviada ${hora(new Date(g.ultimoEnvio).toISOString())} · precisión ${Math.round(g.precision)} m` : 'Buscando señal GPS…';
  $app.innerHTML = `<main class="movil">
    <header class="movil__cab">
      <div><strong class="movil__ind">${esc(r.indicativo)}</strong><span class="tenue">${esc(r.tipo)} · ${esc(s.dispositivo.nombre)}</span></div>
      <span class="conexion" data-estado="${M.red ? 'ok' : 'mal'}"><span>${M.red ? 'Conectado' : 'Sin conexión'}</span></span>
    </header>
    <section class="movil__estado e-${cls(r.estado)}" aria-label="Estado actual">
      <span class="tenue">Estado actual</span><b>${esc(r.estado)}</b><span class="tabular" data-desde="${esc(r.estado_desde)}">${dur(seg(r.estado_desde))}</span>
    </section>
    ${i ? `<section class="movil__servicio p-borde-${i.prioridad}" aria-label="Servicio asignado">
      <div class="lin"><span class="prio p${i.prioridad}">${i.prioridad}</span><strong>${esc(i.tipo)}${i.subtipo ? ` · ${esc(i.subtipo)}` : ''}</strong></div>
      <p class="movil__lugar">${esc(i.lugar)}</p>
      ${i.descripcion ? `<p>${esc(i.descripcion)}</p>` : ''}
      <p class="tenue">Activado ${hora(a?.activado)}${i.afectados != null ? ` · ${esc(i.afectados)} afectados` : ''}${r.canal ? ` · Canal ${esc(r.canal)}` : ''}</p>
      ${destino ? `<a class="btn btn--grande" href="${destino}" target="_blank" rel="noopener">Cómo llegar</a>` : '<p class="tenue">Sin ubicación en el mapa: confirma la dirección por radio.</p>'}
    </section>` : '<section class="movil__servicio movil__servicio--libre"><strong>Sin servicio asignado</strong><p class="tenue">La pantalla avisará con sonido y vibración cuando la sala te asigne una incidencia. Mantenla abierta.</p></section>'}
    <section aria-label="Cambiar de estado"><h2 class="movil__titulo">Cambiar estado</h2>
      <div class="movil__estados">${ESTADOS_UNIDAD.map((e) => `<button class="btn btn--estado e-${cls(e)}" type="button" data-estado="${esc(e)}" aria-pressed="${r.estado === e}">${esc(e)}</button>`).join('')}</div>
    </section>
    <section class="movil__gps" aria-label="Posición">
      <div><strong>Posición GPS</strong><p class="tenue" id="gps-texto">${esc(gpsTexto)}</p></div>
      <button class="btn ${g.vigilancia == null ? 'btn--prim' : ''}" type="button" id="gps">${g.vigilancia == null ? 'Compartir posición' : 'Dejar de compartir'}</button>
      <p class="tenue movil__nota">La posición solo se envía con esta página abierta y la pantalla encendida. ${'wakeLock' in navigator ? 'La pantalla se mantiene encendida mientras compartes.' : 'Configura el móvil para que no se bloquee.'}</p>
    </section>
    <footer class="movil__pie"><span class="tenue">${esc(M.usuario.nombre)}</span><button class="btn btn--peq" type="button" id="salir">Salir</button></footer>
  </main>`;
  document.getElementById('salir').addEventListener('click', salir);
  document.getElementById('gps').addEventListener('click', () => (M.gps.vigilancia == null ? iniciarGps(true) : pararGps(true)));
  document.querySelectorAll('[data-estado]').forEach((b) => b.addEventListener('click', () => cambiarEstado(b.dataset.estado, b)));
}

async function cambiarEstado(e, b) {
  if (M.s?.recurso.estado === e) return;
  if (e === 'Fuera de servicio' && !confirm('¿Pasar a «Fuera de servicio»? La sala no te asignará servicios.')) return;
  b.disabled = true;
  try { M.s = await M.motor.rpc('unidad_estado', { nuevo: e }); M.ultimaInc = M.s?.incidencia?.id ?? null; aviso(`Estado: ${e}`); try { navigator.vibrate?.(60); } catch { /* nada */ } }
  catch (err) { aviso(err.message, true); }
  pintar();
}

// ---------------------------------------------------------------- GPS
const distancia = (a, b) => { const r = (x) => (x * Math.PI) / 180, R = 6371000; const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng); return 2 * R * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2)); };
function iniciarGps(manual = false) {
  if (!('geolocation' in navigator)) { aviso('Este navegador no permite la localización.', true); return; }
  localStorage.setItem(CLAVE_GPS, '1');
  M.gps.error = '';
  M.gps.vigilancia = navigator.geolocation.watchPosition(async (p) => {
    const pos = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) };
    M.gps.precision = p.coords.accuracy; M.gps.error = '';
    const movido = !M.gps.ultimo || distancia(M.gps.ultimo, pos) > 25;
    if (Date.now() - M.gps.ultimoEnvio > 15000 || (movido && Date.now() - M.gps.ultimoEnvio > 5000)) await enviar(pos, p.coords.accuracy);
    actualizarTextoGps();
  }, (err) => {
    M.gps.error = err.code === 1 ? 'Permiso de ubicación denegado. Actívalo en los ajustes del navegador.' : 'Sin señal GPS. Reintentando…';
    if (err.code === 1) pararGps(false);
    actualizarTextoGps();
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  mantenerPantalla();
  if (manual) pintar();
}
async function enviar(pos, precision) {
  try { await M.motor.rpc('unidad_posicion', { p_lat: pos.lat, p_lng: pos.lng, p_precision: Math.round(precision) }); M.gps.ultimo = pos; M.gps.ultimoEnvio = Date.now(); M.gps.pendiente = null; M.red = true; }
  catch { M.gps.pendiente = { pos, precision }; M.red = false; }
}
function actualizarTextoGps() {
  const el = document.getElementById('gps-texto'); if (!el) return;
  const g = M.gps;
  el.textContent = g.error || (g.ultimo ? `Enviada ${hora(new Date(g.ultimoEnvio).toISOString())} · precisión ${Math.round(g.precision)} m${g.pendiente ? ' · pendiente de reenviar' : ''}` : 'Buscando señal GPS…');
}
function pararGps(manual) {
  if (M.gps.vigilancia != null) navigator.geolocation.clearWatch(M.gps.vigilancia);
  M.gps.vigilancia = null; if (manual) localStorage.removeItem(CLAVE_GPS);
  M.bloqueo?.release?.(); M.bloqueo = null;
  if (manual) pintar();
}
async function mantenerPantalla() { try { if ('wakeLock' in navigator && document.visibilityState === 'visible') M.bloqueo = await navigator.wakeLock.request('screen'); } catch { /* no disponible */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (M.gps.vigilancia != null) mantenerPantalla(); if (M.usuario?.rol === 'unidad') refrescar(); } });
addEventListener('online', () => { if (M.gps.pendiente) enviar(M.gps.pendiente.pos, M.gps.pendiente.precision); refrescar(); });

function pararTodo() { clearInterval(M.sondeo); M.sondeo = null; pararGps(false); }
async function salir() { pararTodo(); localStorage.removeItem(CLAVE_GPS); await M.motor.salir(); M.usuario = null; M.s = undefined; pantallaAcceso(); }

// Cronómetro del estado
setInterval(() => document.querySelectorAll('[data-desde]').forEach((el) => { el.textContent = dur(seg(el.dataset.desde)); }), 1000);

(async () => {
  try {
    M.motor = await crearMotor();
    M.usuario = await M.motor.sesion();
  } catch (e) { $app.innerHTML = `<p class="vacio">No se pudo iniciar: ${esc(e.message)}</p>`; return; }
  if (M.usuario) await arrancar(); else pantallaAcceso();
})();
