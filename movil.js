// App de los recursos de calle (instalable): servicio asignado, acuse, estados, ruta, mapa,
// mensajes con la sala y posición GPS. La cuenta de unidad no lee tablas: todo pasa por las
// funciones seguras unidad_servicio, unidad_recibido, unidad_estado, unidad_mensaje y unidad_posicion.
import { config } from './config.js';
import { crearMotor, ESTADOS_UNIDAD, RESULTADOS_INFORME } from './datos.js';

const $app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtHora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });
const hora = (iso) => (iso ? fmtHora.format(new Date(iso)) : '—');
const seg = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
const dur = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const cls = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-');
const CLAVE_GPS = 'panel-unidad-gps';
const RAPIDOS = ['Recibido, salimos', 'Llegamos en 5 minutos', 'Situación controlada', 'Necesitamos apoyo sanitario', 'Necesitamos apoyo policial', 'Necesitamos bomberos', 'Necesitamos más recursos', 'Acceso complicado: indicad otra ruta'];
const M = {
  motor: null, usuario: null, s: undefined, ultimaInc: null, ultimoMsj: null, noLeidos: 0, pestana: 'servicio', sondeo: null,
  gps: { vigilancia: null, ultimo: null, ultimoEnvio: 0, precision: null, error: '', pendiente: null }, bloqueo: null, red: true, mapa: null, capas: null, instalar: null,
};

function aviso(texto, error = false) {
  const el = document.createElement('div');
  el.className = `aviso${error ? ' aviso--error' : ''}`;
  el.textContent = texto;
  document.getElementById('avisos').append(el);
  setTimeout(() => { el.dataset.sale = ''; setTimeout(() => el.remove(), 320); }, error ? 6000 : 3000);
}
function vibrar(p) { try { navigator.vibrate?.(p); } catch { /* sin vibración */ } }
function pitar(veces = 3) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    for (let n = 0; n < veces; n++) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; g.gain.value = 0.25; o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + n * 0.35); o.stop(ctx.currentTime + n * 0.35 + 0.22); }
  } catch { /* sin sonido */ }
}

// ---------------------------------------------------------------- acceso
function pantallaAcceso(error = '') {
  pararTodo();
  $app.innerHTML = `<main class="acceso"><form class="acceso__caja" id="f-acceso" novalidate>
    <div class="acceso__logo"><img src="marca/DDE_logo_360.png" srcset="marca/DDE_logo_540.png 1.5x" width="240" height="56" alt="${esc(config.entidad || 'Panel operativo')}" /></div>
    <div class="acceso__marca"><h1>App de unidades</h1><p>Entra con la cuenta de tu recurso.</p></div>
    <label class="campo"><span>Correo</span><input name="email" type="email" autocomplete="username" required spellcheck="false" /></label>
    <label class="campo"><span>Contraseña</span><input name="clave" type="password" autocomplete="current-password" required /></label>
    <p class="acceso__error" role="alert" id="err">${esc(error)}</p>
    <button class="btn btn--prim btn--grande" type="submit">Entrar</button>
    ${M.motor.demo ? '<div class="demo-nota"><strong>Modo demostración</strong>Contraseña demo1234.<div class="fila"><button type="button" class="btn btn--peq" data-demo="unidad@demo.es">Entrar como SVB-2</button><button type="button" class="btn btn--peq" data-demo="policia@demo.es">Entrar como POL-2</button></div></div>' : ''}
    <p class="acceso__pie"><a href="./">Consola de sala</a></p>
  </form></main>`;
  const f = document.getElementById('f-acceso');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = f.querySelector('[type=submit]'); b.disabled = true; b.textContent = 'Entrando…';
    try { M.usuario = await M.motor.entrar(f.email.value.trim(), f.clave.value); await arrancar(); }
    catch (e) { document.getElementById('err').textContent = e.message; b.disabled = false; b.textContent = 'Entrar'; }
  });
  f.querySelectorAll('[data-demo]').forEach((b) => b.addEventListener('click', () => { f.email.value = b.dataset.demo; f.clave.value = 'demo1234'; f.requestSubmit(); }));
}

async function arrancar() {
  if (M.usuario.rol !== 'unidad') {
    $app.innerHTML = `<main class="acceso"><div class="acceso__caja"><div class="acceso__marca"><h1>Esta app es para unidades</h1><p>Tu cuenta es de personal de sala. Usa la consola.</p></div>
      <a class="btn btn--prim btn--grande" href="./">Abrir la consola</a><button class="btn" type="button" id="salir">Salir</button></div></main>`;
    document.getElementById('salir').addEventListener('click', salir);
    return;
  }
  M.s = undefined; M.ultimoMsj = null;
  await refrescar(true);
  clearInterval(M.sondeo); M.sondeo = setInterval(() => refrescar(), 8000);
  if (localStorage.getItem(CLAVE_GPS) === '1') iniciarGps();
}

async function refrescar(primera = false) {
  let s;
  try { M.motor.releer?.(); s = await M.motor.rpc('unidad_servicio'); M.red = true; }
  catch (e) {
    M.red = false; marcarRed();
    if (/sesión|JWT|token/i.test(e.message)) pantallaAcceso('La sesión ha caducado. Vuelve a entrar.');
    return;
  }
  const nueva = s?.incidencia?.id ?? null;
  if (!primera && nueva && nueva !== M.ultimaInc) { vibrar([400, 150, 400, 150, 400]); pitar(3); aviso(`Nuevo servicio: ${s.incidencia.tipo} · ${s.incidencia.lugar}`); M.pestana = 'servicio'; }
  M.ultimaInc = nueva;
  // Mensajes nuevos de la sala
  const recibidos = (s?.mensajes || []).filter((m) => m.de !== s.recurso.indicativo);
  const max = Math.max(0, ...recibidos.map((m) => m.id));
  if (M.ultimoMsj != null && max > M.ultimoMsj) {
    const nuevos = recibidos.filter((m) => m.id > M.ultimoMsj);
    if (M.pestana !== 'mensajes') M.noLeidos += nuevos.length;
    vibrar([200, 100, 200]); pitar(nuevos.some((m) => m.prioridad !== 'Rutina') ? 3 : 1);
    nuevos.forEach((m) => aviso(`${m.de}: ${m.texto}`, m.prioridad !== 'Rutina'));
  }
  M.ultimoMsj = Math.max(M.ultimoMsj ?? 0, max);
  const antes = M.s;
  M.s = s;
  if (s === null || antes === undefined || antes === null) pintar(); else actualizar();
}

// ---------------------------------------------------------------- pantalla
function pintar() {
  const s = M.s;
  if (s === null) {
    destruirMapa();
    $app.innerHTML = `<main class="movil"><header class="movil__cab"><strong>Sin recurso vinculado</strong><button class="btn btn--peq" type="button" id="salir">Salir</button></header>
      <div class="movil__vacio"><p>Esta cuenta no está vinculada a ningún recurso de un dispositivo activo.</p><p class="tenue">Pide a la sala que vincule tu cuenta a tu recurso.</p>
      <button class="btn btn--grande" type="button" id="reintentar">Volver a comprobar</button></div></main>`;
    document.getElementById('salir').addEventListener('click', salir);
    document.getElementById('reintentar').addEventListener('click', () => refrescar());
    return;
  }
  if (!s) return;
  destruirMapa();
  $app.innerHTML = `<div class="app">
    <header class="app__cab">
      <div class="crece"><strong class="movil__ind">${esc(s.recurso.indicativo)}</strong><span class="tenue app__sub">${esc(s.recurso.servicio)} · ${esc(s.recurso.tipo)}</span></div>
      <button class="btn btn--peq" type="button" id="gps" aria-pressed="${M.gps.vigilancia != null}"></button>
      <span class="conexion" id="red"><span></span></span>
    </header>
    <main class="app__cuerpo">
      <section class="app__panel" data-pestana="servicio" aria-label="Servicio">
        <div id="m-estado"></div>
        <div id="m-servicio"></div>
        <h2 class="movil__titulo">Cambiar estado</h2>
        <div class="movil__estados" id="m-botones"></div>
        <div id="m-informe"></div>
        <div class="movil__pie"><span class="tenue">${esc(s.dispositivo.nombre)}</span><button class="btn btn--peq" type="button" id="instalar" hidden>Instalar app</button><button class="btn btn--peq" type="button" id="salir">Salir</button></div>
      </section>
      <section class="app__panel app__panel--mapa" data-pestana="mapa" aria-label="Mapa"><div id="m-mapa"></div><button class="btn btn--peq app__centrar" type="button" id="centrar">Centrar</button></section>
      <section class="app__panel" data-pestana="mensajes" aria-label="Mensajes">
        <ol class="chat" id="m-chat" aria-live="polite"></ol>
        <div class="rapidos" role="group" aria-label="Mensajes rápidos">${RAPIDOS.map((t) => `<button class="btn btn--peq" type="button" data-rapido="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        <form class="chat__form" id="f-msj"><label class="oculto" for="msj-texto">Mensaje a la sala</label><input id="msj-texto" name="texto" maxlength="500" placeholder="Mensaje a la sala" autocomplete="off" />
          <label class="chat__urg"><input type="checkbox" name="urgente" /> Urgente</label><button class="btn btn--prim" type="submit">Enviar</button></form>
      </section>
    </main>
    <nav class="app__nav" aria-label="Secciones">${[['servicio', 'Servicio'], ['mapa', 'Mapa'], ['mensajes', 'Mensajes']].map(([k, t]) => `<button type="button" data-ir="${k}">${t}<span class="app__badge" id="badge-${k}"></span></button>`).join('')}</nav>
  </div>`;
  document.getElementById('salir').addEventListener('click', salir);
  document.getElementById('gps').addEventListener('click', () => (M.gps.vigilancia == null ? iniciarGps() : pararGps(true)));
  document.getElementById('centrar').addEventListener('click', () => centrarMapa(true));
  document.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => irA(b.dataset.ir)));
  document.querySelectorAll('[data-rapido]').forEach((b) => b.addEventListener('click', () => enviarMensaje(b.dataset.rapido, /Necesitamos|complicado/.test(b.dataset.rapido))));
  document.getElementById('f-msj').addEventListener('submit', (ev) => { ev.preventDefault(); const f = ev.target; if (f.texto.value.trim()) enviarMensaje(f.texto.value, f.urgente.checked).then((ok) => { if (ok) { f.reset(); } }); });
  const inst = document.getElementById('instalar'); if (M.instalar) { inst.hidden = false; inst.addEventListener('click', async () => { M.instalar.prompt(); M.instalar = null; inst.hidden = true; }); }
  irA(M.pestana);
  actualizar();
}

function irA(p) {
  M.pestana = p;
  document.querySelectorAll('[data-pestana]').forEach((x) => { x.hidden = x.dataset.pestana !== p; });
  document.querySelectorAll('[data-ir]').forEach((b) => b.setAttribute('aria-current', b.dataset.ir === p ? 'page' : 'false'));
  if (p === 'mensajes') { M.noLeidos = 0; const c = document.getElementById('m-chat'); if (c) c.scrollTop = c.scrollHeight; }
  if (p === 'mapa') { montarMapa(); setTimeout(() => { M.mapa?.invalidateSize(); centrarMapa(); }, 50); }
  actualizarInsignias();
}
function actualizarInsignias() {
  const b = document.getElementById('badge-mensajes'); if (b) b.textContent = M.noLeidos ? String(M.noLeidos) : '';
  const s = document.getElementById('badge-servicio'); if (s) s.textContent = M.s?.asignacion && !M.s.asignacion.recibido ? '!' : '';
}
function marcarRed() { const r = document.getElementById('red'); if (r) { r.dataset.estado = M.red ? 'ok' : 'mal'; r.firstChild.textContent = M.red ? 'Conectado' : 'Sin conexión'; } }

function actualizar() {
  const s = M.s; if (!s) return;
  const r = s.recurso, i = s.incidencia, a = s.asignacion;
  marcarRed();
  document.getElementById('m-estado').innerHTML = `<section class="movil__estado e-${cls(r.estado)}" aria-label="Estado actual"><span class="tenue">Estado actual</span><b>${esc(r.estado)}</b><span class="tabular" data-desde="${esc(r.estado_desde)}">${dur(seg(r.estado_desde))}</span></section>`;
  const destino = i?.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lng}` : null;
  document.getElementById('m-servicio').innerHTML = i ? `<section class="movil__servicio p-borde-${i.prioridad}" aria-label="Servicio asignado">
      ${a && !a.recibido ? `<button class="btn btn--grande btn--acuse" type="button" id="acuse">Recibido</button>` : `<p class="tenue">Recibido ${hora(a?.recibido)}</p>`}
      <div class="lin"><span class="prio p${i.prioridad}">${i.prioridad}</span><strong>${esc(i.tipo)}${i.subtipo ? ` · ${esc(i.subtipo)}` : ''}</strong></div>
      <p class="movil__lugar">${esc(i.lugar)}</p>
      ${i.descripcion ? `<p>${esc(i.descripcion)}</p>` : ''}
      <p class="tenue">Activado ${hora(a?.activado)}${i.afectados != null ? ` · ${esc(i.afectados)} afectados` : ''}${i.sector ? ` · ${esc(i.sector)}` : ''}${r.canal ? ` · Canal ${esc(r.canal)}` : ''}</p>
      ${s.companeros?.length ? `<p class="companeros"><span class="tenue">También asignados:</span> ${s.companeros.map((c) => `<span class="chip e-${cls(c.estado)}">${esc(c.indicativo)} · ${esc(c.estado)}</span>`).join(' ')}</p>` : ''}
      <div class="lin">${destino ? `<a class="btn btn--grande crece" href="${destino}" target="_blank" rel="noopener">Cómo llegar</a>` : '<p class="tenue">Sin ubicación en el mapa: confirma la dirección con la sala.</p>'}
        <button class="btn btn--grande" type="button" data-ir-mapa>Ver mapa</button></div>
    </section>` : '<section class="movil__servicio movil__servicio--libre"><strong>Sin servicio asignado</strong><p class="tenue">La app avisará con sonido y vibración cuando la sala te asigne una incidencia.</p></section>';
  document.getElementById('acuse')?.addEventListener('click', acusar);
  document.querySelector('[data-ir-mapa]')?.addEventListener('click', () => irA('mapa'));
  document.getElementById('m-botones').innerHTML = ESTADOS_UNIDAD.map((e) => `<button class="btn btn--estado e-${cls(e)}" type="button" data-estado="${esc(e)}" aria-pressed="${r.estado === e}">${esc(e)}</button>`).join('');
  document.querySelectorAll('[data-estado]').forEach((b) => b.addEventListener('click', () => cambiarEstado(b.dataset.estado, b)));
  const chat = document.getElementById('m-chat');
  const abajo = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
  const lista = [...(s.mensajes || [])].reverse();
  chat.innerHTML = lista.length ? lista.map((m) => `<li class="chat__msj${m.de === r.indicativo ? ' chat__msj--mio' : ''} msj-${cls(m.prioridad)}"><span class="chat__meta">${esc(m.de === r.indicativo ? 'Tú' : m.de)}${m.para === 'Todas las unidades' ? ' → todas' : ''} · ${hora(m.hora)}${m.prioridad !== 'Rutina' ? ` · ${esc(m.prioridad)}` : ''}</span>${esc(m.texto)}</li>`).join('')
    : '<li class="tenue chat__vacio">Sin mensajes. Lo que envíes aquí llega a la sala al momento.</li>';
  if (abajo || M.pestana !== 'mensajes') chat.scrollTop = chat.scrollHeight;
  pintarInforme();
  pintarGpsBoton();
  actualizarMapa();
  actualizarInsignias();
}

// Informe de intervención: solo se repinta si cambia el servicio o los enviados, y nunca mientras se escribe
function pintarInforme() {
  const cont = document.getElementById('m-informe'); if (!cont) return;
  const inf = M.s?.informe_sobre;
  const clave = inf ? `${inf.incidencia_id}-${inf.enviados.length}` : '';
  if (cont.dataset.clave === clave || (cont.contains(document.activeElement) && document.activeElement !== document.body)) return;
  cont.dataset.clave = clave;
  if (!inf) { cont.innerHTML = ''; return; }
  const hecho = inf.enviados.length > 0;
  cont.innerHTML = `<section class="movil__informe" aria-label="Informe de intervención">
    <div class="lin"><h2 class="movil__titulo crece">Informe de intervención</h2>${hecho ? '<span class="estado e-Emitido">Enviado</span>' : (inf.activo ? '' : '<span class="estado e-Activado">Pendiente</span>')}</div>
    <p class="tenue">INC-${String(inf.incidencia_id).padStart(4, '0')} · ${esc(inf.tipo)} · ${esc(inf.lugar)}</p>
    ${hecho ? `<ul class="lista">${inf.enviados.map((x) => `<li><span class="tabular tenue">${hora(x.hora)}</span> ${esc(x.resultado)}</li>`).join('')}</ul>` : ''}
    <details${hecho ? '' : ' open'}><summary class="tenue">${hecho ? 'Enviar otro informe' : 'Rellenar al terminar el servicio'}</summary>
      <form id="f-informe" class="movil__form">
        <label class="campo"><span>Resultado</span><select name="resultado">${RESULTADOS_INFORME.map((r) => `<option>${esc(r)}</option>`).join('')}</select></label>
        <label class="campo"><span>Personas atendidas</span><input name="atendidos" type="number" min="0" max="9999" inputmode="numeric" /></label>
        <label class="campo"><span>Actuaciones y observaciones</span><textarea name="texto" rows="3" maxlength="2000" placeholder="Qué encontrasteis, qué hicisteis, cómo queda"></textarea></label>
        <button class="btn btn--prim btn--grande" type="submit">Enviar informe</button>
      </form></details></section>`;
  document.getElementById('f-informe').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = ev.target; const b = f.querySelector('[type=submit]'); b.disabled = true;
    try {
      M.s = await M.motor.rpc('unidad_informe', { p_resultado: f.resultado.value, p_atendidos: f.atendidos.value === '' ? null : Number(f.atendidos.value), p_texto: f.texto.value.trim() || null });
      document.activeElement?.blur(); aviso('Informe enviado a la sala'); vibrar(60); cont.dataset.clave = ''; actualizar();
    } catch (e) { aviso(e.message, true); b.disabled = false; }
  });
}

// ---------------------------------------------------------------- acciones
async function acusar() {
  try { M.s = await M.motor.rpc('unidad_recibido'); vibrar(60); aviso('Acuse enviado a la sala'); actualizar(); } catch (e) { aviso(e.message, true); }
}
async function cambiarEstado(e, b) {
  if (M.s?.recurso.estado === e) return;
  if (e === 'Fuera de servicio' && !confirm('¿Pasar a «Fuera de servicio»? La sala no te asignará servicios.')) return;
  b.disabled = true;
  try {
    if (M.s?.asignacion && !M.s.asignacion.recibido) await M.motor.rpc('unidad_recibido');
    M.s = await M.motor.rpc('unidad_estado', { nuevo: e }); M.ultimaInc = M.s?.incidencia?.id ?? null; aviso(`Estado: ${e}`); vibrar(60);
  } catch (err) { aviso(err.message, true); }
  actualizar();
}
async function enviarMensaje(texto, urgente) {
  try { M.s = await M.motor.rpc('unidad_mensaje', { p_texto: texto.trim(), p_prioridad: urgente ? 'Urgente' : 'Rutina' }); M.ultimoMsj = Math.max(M.ultimoMsj ?? 0, ...(M.s?.mensajes || []).map((m) => m.id)); aviso('Mensaje enviado'); vibrar(40); actualizar(); if (M.pestana !== 'mensajes') irA('mensajes'); return true; }
  catch (e) { aviso(e.message, true); return false; }
}

// ---------------------------------------------------------------- mapa
function montarMapa() {
  if (M.mapa || !window.L) return;
  const el = document.getElementById('m-mapa'); if (!el) return;
  M.mapa = L.map(el, { zoomControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(M.mapa);
  M.capas = L.layerGroup().addTo(M.mapa);
  M.mapa.setView([40.2, -3.7], 6);
  actualizarMapa();
}
function destruirMapa() { if (M.mapa) { M.mapa.remove(); M.mapa = null; M.capas = null; } }
const icono = (html) => L.divIcon({ className: '', html, iconSize: null });
function actualizarMapa() {
  if (!M.mapa || !M.s) return;
  M.capas.clearLayers();
  const { recurso: r, incidencia: i, companeros = [] } = M.s;
  const yo = M.gps.ultimo || (r.lat != null ? { lat: r.lat, lng: r.lng } : null);
  if (i?.lat != null) L.marker([i.lat, i.lng], { icon: icono(`<span class="mk mk--inc p${i.prioridad}"><span>${i.prioridad}</span></span>`), title: i.lugar }).bindPopup(`<strong>${esc(i.tipo)}</strong><br>${esc(i.lugar)}`).addTo(M.capas);
  companeros.filter((c) => c.lat != null).forEach((c) => L.marker([c.lat, c.lng], { icon: icono(`<span class="mk mk--rec" data-estado="${esc(c.estado)}">${esc(c.indicativo)}</span>`), title: c.indicativo }).addTo(M.capas));
  if (yo) L.marker([yo.lat, yo.lng], { icon: icono(`<span class="mk mk--yo">${esc(r.indicativo)}</span>`), zIndexOffset: 1000, title: 'Tu posición' }).addTo(M.capas);
}
function centrarMapa(forzar = false) {
  if (!M.mapa || !M.s) return;
  const { recurso: r, incidencia: i } = M.s;
  const yo = M.gps.ultimo || (r.lat != null ? { lat: r.lat, lng: r.lng } : null);
  const pts = [yo, i?.lat != null ? { lat: i.lat, lng: i.lng } : null].filter(Boolean).map((p) => [p.lat, p.lng]);
  if (pts.length > 1) M.mapa.fitBounds(pts, { padding: [40, 40], maxZoom: 17 });
  else if (pts.length) M.mapa.setView(pts[0], 16);
  else if (forzar) aviso('Sin posición todavía. Activa el GPS.', true);
}

// ---------------------------------------------------------------- GPS
const distancia = (a, b) => { const r = (x) => (x * Math.PI) / 180, R = 6371000; const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng); return 2 * R * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2)); };
function pintarGpsBoton() {
  const b = document.getElementById('gps'); if (!b) return;
  const g = M.gps;
  b.setAttribute('aria-pressed', String(g.vigilancia != null));
  b.className = `btn btn--peq gps-boton${g.vigilancia == null ? '' : g.error ? ' gps-boton--mal' : ' gps-boton--ok'}`;
  b.textContent = g.vigilancia == null ? 'GPS apagado' : g.error ? 'GPS sin señal' : g.ultimo ? `GPS ±${Math.round(g.precision)} m` : 'GPS buscando…';
  b.title = g.error || (g.ultimoEnvio ? `Última posición enviada a las ${hora(new Date(g.ultimoEnvio).toISOString())}` : 'Pulsa para compartir tu posición con la sala');
}
function iniciarGps() {
  if (!('geolocation' in navigator)) { aviso('Este móvil no permite la localización.', true); return; }
  localStorage.setItem(CLAVE_GPS, '1');
  M.gps.error = '';
  M.gps.vigilancia = navigator.geolocation.watchPosition(async (p) => {
    const pos = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) };
    M.gps.precision = p.coords.accuracy; M.gps.error = '';
    const movido = !M.gps.ultimo || distancia(M.gps.ultimo, pos) > 25;
    if (Date.now() - M.gps.ultimoEnvio > 15000 || (movido && Date.now() - M.gps.ultimoEnvio > 5000)) await enviarPos(pos, p.coords.accuracy);
    pintarGpsBoton(); actualizarMapa();
  }, (err) => {
    M.gps.error = err.code === 1 ? 'Permiso de ubicación denegado. Actívalo en los ajustes del móvil.' : 'Sin señal GPS. Reintentando…';
    if (err.code === 1) { aviso(M.gps.error, true); pararGps(false); }
    pintarGpsBoton();
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  mantenerPantalla(); pintarGpsBoton();
}
async function enviarPos(pos, precision) {
  try { await M.motor.rpc('unidad_posicion', { p_lat: pos.lat, p_lng: pos.lng, p_precision: Math.round(precision) }); M.gps.ultimo = pos; M.gps.ultimoEnvio = Date.now(); M.gps.pendiente = null; M.red = true; }
  catch { M.gps.pendiente = { pos, precision }; M.red = false; }
  marcarRed();
}
function pararGps(manual) {
  if (M.gps.vigilancia != null) navigator.geolocation.clearWatch(M.gps.vigilancia);
  M.gps.vigilancia = null; if (manual) localStorage.removeItem(CLAVE_GPS);
  M.bloqueo?.release?.(); M.bloqueo = null;
  pintarGpsBoton();
}
async function mantenerPantalla() { try { if ('wakeLock' in navigator && document.visibilityState === 'visible') M.bloqueo = await navigator.wakeLock.request('screen'); } catch { /* no disponible */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (M.gps.vigilancia != null) mantenerPantalla(); if (M.usuario?.rol === 'unidad') refrescar(); } });
addEventListener('online', () => { if (M.gps.pendiente) enviarPos(M.gps.pendiente.pos, M.gps.pendiente.precision); refrescar(); });
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); M.instalar = e; const b = document.getElementById('instalar'); if (b) { b.hidden = false; b.onclick = () => { M.instalar?.prompt(); M.instalar = null; b.hidden = true; }; } });

function pararTodo() { clearInterval(M.sondeo); M.sondeo = null; pararGps(false); destruirMapa(); }
async function salir() { pararTodo(); localStorage.removeItem(CLAVE_GPS); await M.motor.salir(); M.usuario = null; M.s = undefined; pantallaAcceso(); }

setInterval(() => document.querySelectorAll('[data-desde]').forEach((el) => { el.textContent = dur(seg(el.dataset.desde)); }), 1000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { /* la app funciona igual sin él */ });

(async () => {
  try {
    M.motor = await crearMotor();
    M.usuario = await M.motor.sesion();
  } catch (e) { $app.innerHTML = `<p class="vacio">No se pudo iniciar: ${esc(e.message)}</p>`; return; }
  if (M.usuario) await arrancar(); else pantallaAcceso();
})();
