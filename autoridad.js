// App de autoridades (instalable): situación del dispositivo en directo para la dirección del plan,
// alcaldía y jefes de servicio. Pueden decidir la situación operativa y los objetivos, emitir
// comunicados, anotar decisiones y órdenes y enviar mensajes. No mueven recursos ni crean incidencias:
// eso lo hace la sala. Los permisos los garantiza la base de datos.
import { config } from './config.js';
import { crearMotor, TABLAS, SERVICIOS } from './datos.js';

const $app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtHora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });
const hora = (iso) => (iso ? fmtHora.format(new Date(iso)) : '—');
const seg = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
const dur = (s) => { if (s == null || Number.isNaN(s)) return '—'; s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const entre = (a, b) => (a && b ? (new Date(b) - new Date(a)) / 1000 : null);
const cls = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-');
const opciones = (lista, actual) => lista.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(actual ?? '') ? ' selected' : ''}>${esc(t)}</option>`; }).join('');
const codInc = (i) => `INC-${String(i.id).padStart(4, '0')}`;
const NIVELES = [[0, 'Situación 0', 'Seguimiento y alerta. Medios ordinarios.'], [1, 'Situación 1', 'Se activa el plan con los medios propios.'], [2, 'Situación 2', 'Medios extraordinarios o de otras administraciones.'], [3, 'Situación 3', 'Emergencia de interés nacional.']];
const PESTANAS = [['situacion', 'Situación'], ['mapa', 'Mapa'], ['incidencias', 'Incidencias'], ['recursos', 'Recursos'], ['comunicados', 'Comunicados'], ['diario', 'Diario']];
const A = { motor: null, usuario: null, dispositivos: [], disp: null, d: Object.fromEntries(TABLAS.map((t) => [t, []])), pestana: 'situacion', filtroInc: 'activas', abierta: null, mapa: null, capas: null, desconectar: null, conocidas: null, nivelVisto: null, ultimoMsj: null };

function aviso(texto, error = false) {
  const el = document.createElement('div');
  el.className = `aviso${error ? ' aviso--error' : ''}`;
  el.setAttribute('role', error ? 'alert' : 'status');
  el.textContent = texto;
  document.getElementById('avisos').append(el);
  setTimeout(() => { el.dataset.sale = ''; setTimeout(() => el.remove(), 320); }, error ? 6000 : 3500);
}
function alerta(veces = 2) {
  try { navigator.vibrate?.([250, 120, 250]); } catch { /* sin vibración */ }
  try { A.audio ||= new (window.AudioContext || window.webkitAudioContext)(); for (let n = 0; n < veces; n++) { const o = A.audio.createOscillator(), g = A.audio.createGain(); o.frequency.value = 880; g.gain.value = 0.2; o.connect(g); g.connect(A.audio.destination); o.start(A.audio.currentTime + n * 0.3); o.stop(A.audio.currentTime + n * 0.3 + 0.18); } } catch { /* sin sonido */ }
}
async function intenta(fn, ok) { try { const r = await fn(); if (ok) aviso(ok); return r ?? true; } catch (e) { aviso(e.message, true); return null; } }
const porId = (t, id) => A.d[t].find((x) => String(x.id) === String(id));
const dispActual = () => A.dispositivos.find((x) => x.id === A.disp);
const activas = (inc) => A.d.asignaciones.filter((a) => a.activo && a.incidencia_id === inc);
const ocupado = (r) => !['Disponible', 'Fuera de servicio'].includes(r.estado);
const tRespuesta = (i) => { const l = A.d.asignaciones.filter((a) => a.incidencia_id === i.id && a.en_lugar).map((a) => a.en_lugar).sort(); return l.length ? entre(i.hora, l[0]) : null; };
const puedeDecidir = () => ['coordinador', 'autoridad'].includes(A.usuario?.rol);
const puedeCoordinar = () => ['coordinador', 'operador', 'autoridad'].includes(A.usuario?.rol);

// ---------------------------------------------------------------- acceso
function pantallaAcceso(error = '') {
  A.desconectar?.(); destruirMapa();
  $app.innerHTML = `<main class="acceso"><form class="acceso__caja" id="f-acceso" novalidate>
    <div class="acceso__logo"><img src="marca/DDE_logo_360.png" srcset="marca/DDE_logo_540.png 1.5x" width="240" height="56" alt="${esc(config.entidad || 'Panel operativo')}" /></div>
    <div class="acceso__marca"><h1>App de autoridades</h1><p>Situación del dispositivo en directo para la dirección y las autoridades.</p></div>
    <label class="campo"><span>Correo</span><input name="email" type="email" autocomplete="username" required spellcheck="false" /></label>
    <label class="campo"><span>Contraseña</span><input name="clave" type="password" autocomplete="current-password" required /></label>
    <p class="acceso__error" role="alert" id="err">${esc(error)}</p>
    <button class="btn btn--prim btn--grande" type="submit">Entrar</button>
    ${A.motor.demo ? '<div class="demo-nota"><strong>Modo demostración</strong>Contraseña demo1234.<div class="fila"><button type="button" class="btn btn--peq" data-demo="autoridad@demo.es">Entrar como autoridad</button></div></div>' : ''}
    <p class="acceso__pie"><a href="./">Consola de sala</a><a href="movil.html">App de unidades</a></p>
  </form></main>`;
  const f = document.getElementById('f-acceso');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = f.querySelector('[type=submit]'); b.disabled = true; b.textContent = 'Entrando…';
    try { A.usuario = await A.motor.entrar(f.email.value.trim(), f.clave.value); await arrancar(); }
    catch (e) { document.getElementById('err').textContent = e.message; b.disabled = false; b.textContent = 'Entrar'; }
  });
  f.querySelectorAll('[data-demo]').forEach((b) => b.addEventListener('click', () => { f.email.value = b.dataset.demo; f.clave.value = 'demo1234'; f.requestSubmit(); }));
}

async function arrancar() {
  if (A.usuario.rol === 'unidad') { location.href = 'movil.html'; return; }
  A.dispositivos = await A.motor.dispositivos();
  const guardado = Number(localStorage.getItem('autoridad-disp')) || null;
  A.disp = (A.dispositivos.find((x) => x.id === guardado && x.activo) || A.dispositivos.find((x) => x.activo) || A.dispositivos[0])?.id ?? null;
  await cargar();
  pintar();
}
async function cargar() {
  A.d = Object.fromEntries(await Promise.all(TABLAS.map(async (t) => [t, A.disp ? await A.motor.listar(t, A.disp) : []])));
  A.conocidas = null; A.nivelVisto = dispActual()?.nivel ?? null; A.ultimoMsj = null;
  comprobarNovedades();
  suscribir();
}
function suscribir() {
  A.desconectar?.();
  if (!A.disp) return;
  let pendientes = new Set(), t = null;
  A.desconectar = A.motor.alCambiar(A.disp, async (tabla, estado, carga) => {
    if (estado) { const ok = estado === 'SUBSCRIBED'; const c = document.getElementById('red'); if (c) { c.dataset.estado = ok ? 'ok' : 'mal'; c.firstChild.textContent = ok ? 'En directo' : 'Reconectando…'; } if (!ok) A.corte = true; else if (A.corte) { A.corte = false; await recargarTodo(); } return; }
    if (!tabla) return;
    if (tabla === 'recursos' && carga?.eventType === 'UPDATE' && carga.new?.id != null) { const k = A.d.recursos.findIndex((r) => r.id === carga.new.id); if (k >= 0) { A.d.recursos[k] = { ...A.d.recursos[k], ...carga.new }; programar(); return; } }
    if (tabla === 'todas') TABLAS.forEach((x) => pendientes.add(x)); else pendientes.add(tabla);
    if (tabla === 'dispositivos' || tabla === 'todas') pendientes.add('dispositivos');
    clearTimeout(t);
    t = setTimeout(async () => {
      const lista = [...pendientes]; pendientes = new Set();
      await Promise.all(lista.map(async (x) => { if (x === 'dispositivos') A.dispositivos = await A.motor.dispositivos(); else if (TABLAS.includes(x)) A.d[x] = await A.motor.listar(x, A.disp); }));
      comprobarNovedades(); actualizar();
    }, 250);
  });
}
let tPintar = null;
function programar() { clearTimeout(tPintar); tPintar = setTimeout(actualizar, 300); }
async function recargarTodo() { A.dispositivos = await A.motor.dispositivos(); A.d = Object.fromEntries(await Promise.all(TABLAS.map(async (t) => [t, await A.motor.listar(t, A.disp)]))); comprobarNovedades(); actualizar(); }

// Avisos: cambio de situación, incidencia de prioridad 1, comunicado emitido y mensajes a la dirección
function comprobarNovedades() {
  const dsp = dispActual(); if (!dsp) return;
  if (A.nivelVisto != null && dsp.nivel !== A.nivelVisto) { alerta(3); aviso(`Cambio a ${NIVELES[dsp.nivel][1]}`, true); }
  A.nivelVisto = dsp.nivel;
  const ids = new Set(A.d.incidencias.map((i) => i.id));
  if (A.conocidas) A.d.incidencias.filter((i) => !A.conocidas.has(i.id) && i.estado !== 'Cerrada').forEach((i) => { if (i.prioridad === 1) alerta(2); aviso(`Nueva incidencia ${codInc(i)}: ${i.tipo} · ${i.lugar}`, i.prioridad === 1); });
  A.conocidas = ids;
  const paraMi = A.d.mensajes.filter((m) => [A.usuario.nombre, 'Dirección', 'Autoridades'].includes(m.para));
  const max = Math.max(0, ...paraMi.map((m) => m.id));
  if (A.ultimoMsj != null) paraMi.filter((m) => m.id > A.ultimoMsj).forEach((m) => { alerta(1); aviso(`${m.de}: ${m.texto}`, m.prioridad !== 'Rutina'); });
  A.ultimoMsj = Math.max(A.ultimoMsj ?? 0, max);
}

// ---------------------------------------------------------------- estructura
function pintar() {
  destruirMapa();
  const dsp = dispActual();
  $app.innerHTML = `<div class="app app--ancha">
    <header class="app__cab">
      <img class="aut__logo" src="marca/DDE_isotipo_192.png" width="28" height="28" alt="" />
      <div class="crece"><label class="oculto" for="sel-disp">Dispositivo</label><select id="sel-disp" class="mini aut__disp">${A.dispositivos.length ? opciones(A.dispositivos.map((x) => [x.id, `${x.nombre}${x.activo ? '' : ' (cerrado)'}`]), A.disp) : '<option>Sin dispositivos</option>'}</select>
        <span class="tenue app__sub">${esc(A.usuario.nombre)} · ${A.usuario.rol === 'autoridad' ? 'Autoridad' : esc(A.usuario.rol)}</span></div>
      <span id="cab-nivel"></span>
      <span class="conexion" id="red" data-estado="ok"><span>En directo</span></span>
      <button class="btn btn--peq" type="button" id="salir">Salir</button>
    </header>
    <nav class="aut__nav" aria-label="Secciones">${PESTANAS.map(([k, t]) => `<button type="button" data-ir="${k}">${t}<span class="app__badge" id="badge-${k}"></span></button>`).join('')}</nav>
    <main class="app__cuerpo" id="cuerpo">${dsp ? '' : '<p class="vacio">No hay ningún dispositivo.</p>'}</main>
  </div>`;
  document.getElementById('salir').addEventListener('click', salir);
  document.getElementById('sel-disp').addEventListener('change', async (ev) => { A.disp = Number(ev.target.value); localStorage.setItem('autoridad-disp', A.disp); await cargar(); pintar(); });
  document.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => irA(b.dataset.ir)));
  irA(A.pestana);
}
function irA(p) {
  A.pestana = p; destruirMapa();
  document.querySelectorAll('[data-ir]').forEach((b) => b.setAttribute('aria-current', b.dataset.ir === p ? 'page' : 'false'));
  const c = document.getElementById('cuerpo'); if (!c || !dispActual()) return;
  c.innerHTML = `<section class="aut__panel" data-pestana="${p}" aria-label="${esc(PESTANAS.find((x) => x[0] === p)[1])}">${VISTAS[p]()}</section>`;
  c.scrollTop = 0;
  enganchar(p);
  if (p === 'mapa') montarMapa();
  cabecera();
}
// Repintado en directo sin perder lo que se está escribiendo
function actualizar() {
  cabecera();
  const c = document.querySelector('.aut__panel'); if (!c) return;
  if (A.pestana === 'mapa') { actualizarMapa(); return; }
  const foco = document.activeElement;
  if (foco && c.contains(foco) && foco.matches('input, textarea, select')) {
    c.querySelectorAll('[data-region]').forEach((el) => { if (!el.contains(foco)) { const t = document.createElement('template'); t.innerHTML = VISTAS[A.pestana](); const n = t.content.querySelector(`[data-region="${el.dataset.region}"]`); if (n) el.innerHTML = n.innerHTML; } });
    return;
  }
  const scroll = document.getElementById('cuerpo').scrollTop;
  c.innerHTML = VISTAS[A.pestana](); enganchar(A.pestana);
  document.getElementById('cuerpo').scrollTop = scroll;
}
function cabecera() {
  const dsp = dispActual(); const n = document.getElementById('cab-nivel'); if (!n || !dsp) return;
  n.innerHTML = `${dsp.tipo === 'Simulacro' ? '<span class="etiqueta etiqueta--simulacro">Simulacro</span> ' : ''}<span class="nivel n${dsp.nivel ?? 0}">${esc(NIVELES[dsp.nivel ?? 0][1])}</span>`;
  const pend = A.d.incidencias.filter((i) => i.estado !== 'Cerrada' && !activas(i.id).length).length;
  const b = document.getElementById('badge-incidencias'); if (b) b.textContent = pend ? String(pend) : '';
}

// ---------------------------------------------------------------- vistas
const VISTAS = {
  situacion() {
    const dsp = dispActual(), n = dsp.nivel ?? 0, inc = A.d.incidencias, r = A.d.recursos, v = A.d.asistencias;
    const act = inc.filter((i) => i.estado !== 'Cerrada');
    const resp = inc.map(tRespuesta).filter((x) => x != null);
    const hechos = [
      ...A.d.diario.map((x) => ({ h: x.hora, t: `${x.clase}: ${x.texto}`, q: x.origen, c: x.clase })),
      ...A.d.comunicados.filter((c) => c.estado === 'Emitido').map((c) => ({ h: c.emitido, t: `Comunicado emitido: ${c.asunto}`, q: c.tipo, c: 'Comunicado' })),
      ...inc.map((i) => ({ h: i.hora, t: `${codInc(i)} · ${i.tipo}${i.subtipo ? ` (${i.subtipo})` : ''} en ${i.lugar}`, q: `prioridad ${i.prioridad}`, c: 'Incidencia' })),
      ...A.d.informes.map((f) => ({ h: f.hora, t: `Informe de ${porId('recursos', f.recurso_id)?.indicativo || ''}: ${f.resultado}${f.texto ? ` · ${f.texto}` : ''}`, q: porId('incidencias', f.incidencia_id) ? codInc(porId('incidencias', f.incidencia_id)) : '', c: 'Informe' })),
    ].filter((x) => x.h).sort((a, b) => b.h.localeCompare(a.h)).slice(0, 12);
    return `<div class="aut__situacion caja">
        <div class="caja__cuerpo"><p class="tenue">Situación operativa${dsp.plan ? ` · ${esc(dsp.plan)}` : ''}${dsp.director ? ` · Dirección: ${esc(dsp.director)}` : ''}</p>
          <div class="niveles niveles--grandes" role="group" aria-label="Situación operativa">${NIVELES.map(([k, t, d]) => `<button class="nivel n${k}" type="button" data-nivel="${k}" aria-pressed="${n === k}" title="${esc(d)}"${puedeDecidir() && dsp.activo ? '' : ' disabled'}>${esc(t)}</button>`).join('')}</div>
          <p class="tenue">${esc(NIVELES[n][2])}${puedeDecidir() && dsp.activo ? ' Pulsa otra situación para cambiarla: queda registrada en el diario.' : ''}</p>
          <label class="campo"><span>Objetivos y prioridades</span><textarea id="objetivos" rows="3" maxlength="1000"${puedeDecidir() && dsp.activo ? '' : ' disabled'}>${esc(dsp.objetivos || '')}</textarea></label>
          ${puedeDecidir() && dsp.activo ? '<div class="lin"><span class="crece"></span><button class="btn btn--prim" type="button" id="guardar-objetivos">Guardar objetivos</button></div>' : ''}
        </div></div>
      <div class="kpis kpis--4" data-region="kpis">
        <div class="kpi"><b class="tabular">${act.length}<small class="tenue"> / ${inc.length}</small></b><span>Incidencias activas / total</span></div>
        <div class="kpi${act.some((i) => i.prioridad === 1) ? ' kpi--alerta' : ''}"><b class="tabular">${act.filter((i) => i.prioridad === 1).length}</b><span>Activas de prioridad 1</span></div>
        <div class="kpi"><b class="tabular">${r.filter(ocupado).length}<small class="tenue"> / ${r.length}</small></b><span>Recursos movilizados</span></div>
        <div class="kpi"><b class="tabular">${dur(resp.length ? resp.reduce((s, x) => s + x, 0) / resp.length : null)}</b><span>Respuesta media</span></div>
      </div>
      ${v.length ? `<p class="tenue aut__victimas" data-region="victimas">Víctimas: ${['Rojo', 'Amarillo', 'Verde', 'Negro'].map((c) => `<span class="chip t-${c}">${v.filter((x) => x.color === c).length} ${c.toLowerCase()}</span>`).join(' ')} · ${v.filter((x) => x.salida).length} evacuadas</p>` : ''}
      <div class="caja"><div class="caja__cab"><h3>Últimos hechos</h3></div><ul class="lista crono-lista" data-region="hechos">${hechos.map((x) => `<li><div class="lin"><span class="tabular tenue">${hora(x.h)}</span><span class="clase c-${cls(x.c)}">${esc(x.c)}</span><span class="tenue crece">${esc(x.q || '')}</span></div><p>${esc(x.t)}</p></li>`).join('') || '<li class="vacio">Sin novedades.</li>'}</ul></div>`;
  },
  mapa() { return '<div class="aut__mapa"><div id="a-mapa" role="application" aria-label="Mapa en directo"></div><button class="btn btn--peq app__centrar" type="button" id="encuadrar">Encuadrar</button></div>'; },
  incidencias() {
    const f = A.filtroInc;
    const lista = A.d.incidencias.filter((i) => (f === 'activas') === (i.estado !== 'Cerrada')).sort((a, b) => a.prioridad - b.prioridad || b.hora.localeCompare(a.hora));
    return `<div class="lin aut__filtro" role="group" aria-label="Filtro">${[['activas', 'Activas'], ['cerradas', 'Cerradas']].map(([k, t]) => `<button class="btn btn--peq" type="button" data-filtro="${k}" aria-pressed="${f === k}">${t} <span class="tabular tenue">${A.d.incidencias.filter((i) => (k === 'activas') === (i.estado !== 'Cerrada')).length}</span></button>`).join('')}</div>
      <ul class="aut__lista" data-region="lista">${lista.map((i) => {
        const as = A.d.asignaciones.filter((a) => a.incidencia_id === i.id), inf = A.d.informes.filter((x) => x.incidencia_id === i.id), abierta = A.abierta === i.id;
        return `<li class="aut__inc p-borde-${i.prioridad}${!activas(i.id).length && i.estado !== 'Cerrada' ? ' aut__inc--pend' : ''}">
          <button class="aut__inc-cab" type="button" data-abrir="${i.id}" aria-expanded="${abierta}">
            <span class="lin"><span class="prio p${i.prioridad}">${i.prioridad}</span><strong class="crece">${esc(i.tipo)}${i.subtipo ? ` · ${esc(i.subtipo)}` : ''}</strong><span class="tabular" ${i.estado === 'Cerrada' ? '' : `data-desde="${esc(i.hora)}"`}>${i.estado === 'Cerrada' ? `cerrada ${hora(i.cerrada)}` : dur(seg(i.hora))}</span></span>
            <span class="lin"><span class="tenue">${codInc(i)}</span><span class="crece">${esc(i.lugar)}</span></span>
            <span class="lin chips">${activas(i.id).map((a) => { const r = porId('recursos', a.recurso_id); return r ? `<span class="chip e-${cls(r.estado)}">${esc(r.indicativo)} · ${esc(r.estado)}</span>` : ''; }).join('') || (i.estado === 'Cerrada' ? '' : '<span class="chip chip--alerta">Sin recurso</span>')}${inf.length ? `<span class="chip chip--recom">${inf.length} informe${inf.length > 1 ? 's' : ''}</span>` : ''}</span>
          </button>
          ${abierta ? `<div class="aut__inc-det">
            ${i.descripcion ? `<p>${esc(i.descripcion)}</p>` : ''}
            <p class="tenue">Alta ${hora(i.hora)} · ${esc(i.origen || '')}${i.afectados != null ? ` · ${i.afectados} afectados` : ''}${i.sector ? ` · ${esc(i.sector)}` : ''} · primera llegada ${dur(tRespuesta(i))}</p>
            ${as.length ? `<div class="tabla-env"><table class="tabla-tiempos"><thead><tr><th>Recurso</th><th>Activ.</th><th>Camino</th><th>Lugar</th><th>Fin</th></tr></thead><tbody>${as.map((a) => `<tr><td><strong>${esc(porId('recursos', a.recurso_id)?.indicativo || '')}</strong></td>${['activado', 'en_camino', 'en_lugar', 'fin'].map((c) => `<td class="tabular">${hora(a[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}
            ${inf.length ? `<h4 class="sub">Informes de las unidades</h4><ul class="lista">${inf.map((x) => `<li><div class="lin"><span class="tabular tenue">${hora(x.hora)}</span><strong>${esc(porId('recursos', x.recurso_id)?.indicativo || '')}</strong><span class="clase">${esc(x.resultado)}</span>${x.atendidos != null ? `<span class="tenue">${x.atendidos} atendidos</span>` : ''}</div>${x.texto ? `<p>${esc(x.texto)}</p>` : ''}</li>`).join('')}</ul>` : ''}
          </div>` : ''}
        </li>`; }).join('') || '<li class="vacio">Ninguna.</li>'}</ul>`;
  },
  recursos() {
    const grupos = SERVICIOS.map((s) => [s, A.d.recursos.filter((r) => r.servicio === s)]).filter(([, l]) => l.length);
    return `<div class="tabla-env caja" data-region="resumen"><table><thead><tr><th>Servicio</th><th>Libres</th><th>Ocupados</th><th>Fuera</th></tr></thead><tbody>
        ${grupos.map(([s, l]) => `<tr><td><strong>${esc(s)}</strong></td><td class="tabular">${l.filter((r) => r.estado === 'Disponible').length}</td><td class="tabular">${l.filter(ocupado).length}</td><td class="tabular">${l.filter((r) => r.estado === 'Fuera de servicio').length}</td></tr>`).join('')}</tbody></table></div>
      <div data-region="lista">${grupos.map(([s, l]) => `<h3 class="grupo-serv"><span>${esc(s)}</span></h3><ul class="tablero">${l.map((r) => { const a = A.d.asignaciones.find((x) => x.activo && x.recurso_id === r.id), i = a && porId('incidencias', a.incidencia_id);
        return `<li class="rec e-borde-${cls(r.estado)}"><div class="lin"><strong>${esc(r.indicativo)}</strong><span class="tenue crece rec__tipo">${esc(r.tipo)}</span><span class="estado e-${cls(r.estado)}">${esc(r.estado)}</span></div>${i ? `<span class="tenue">${codInc(i)} · ${esc(i.lugar)}</span>` : ''}</li>`; }).join('')}</ul>`).join('')}</div>`;
  },
  comunicados() {
    return `${puedeCoordinar() ? `<form class="caja caja__cuerpo form" id="f-com">
        <label class="campo"><span>Tipo</span><select name="tipo">${opciones(['Población', 'Organismos', 'Prensa', 'Interno'], 'Población')}</select></label>
        <label class="campo"><span>Destinatarios</span><input name="destinatarios" maxlength="200" /></label>
        <label class="campo ancho"><span>Asunto</span><input name="asunto" required minlength="3" maxlength="120" /></label>
        <label class="campo ancho"><span>Texto</span><textarea name="texto" required minlength="3" maxlength="4000" rows="4"></textarea></label>
        <div class="acciones"><button class="btn" type="submit" name="modo" value="borrador">Guardar borrador</button><button class="btn btn--prim" type="submit" name="modo" value="emitir">Emitir ahora</button></div>
      </form>` : ''}
      <ul class="lista caja" data-region="lista">${A.d.comunicados.map((c) => `<li><div class="lin"><span class="tabular tenue">${hora(c.hora)}</span><span class="clase">${esc(c.tipo)}</span><strong class="crece">${esc(c.asunto)}</strong>
        ${c.estado === 'Emitido' ? `<span class="estado e-Emitido">Emitido ${hora(c.emitido)}</span>` : `<span class="estado e-Borrador">Borrador</span>${puedeCoordinar() ? `<button class="btn btn--peq btn--prim" type="button" data-emitir="${c.id}">Aprobar y emitir</button>` : ''}`}</div>
        ${c.destinatarios ? `<span class="tenue">Para: ${esc(c.destinatarios)}</span>` : ''}<p class="comunicado">${esc(c.texto)}</p></li>`).join('') || '<li class="vacio">Sin comunicados.</li>'}</ul>`;
  },
  diario() {
    const msjs = A.d.mensajes.slice(0, 40);
    return `${puedeCoordinar() ? `<div class="dos"><form class="caja caja__cuerpo form" id="f-diario">
        <label class="campo"><span>Clase</span><select name="clase">${opciones(['Decisión', 'Orden', 'Información', 'Solicitud', 'Situación'], 'Decisión')}</select></label>
        <label class="campo"><span>Para</span><input name="destino" maxlength="80" placeholder="Opcional" /></label>
        <label class="campo ancho"><span>Texto</span><textarea name="texto" required maxlength="1000" rows="3"></textarea></label>
        <div class="acciones"><button class="btn btn--prim" type="submit">Anotar en el diario</button></div></form>
      <form class="caja caja__cuerpo form" id="f-msj">
        <label class="campo"><span>Para</span><select name="para">${opciones(['CECOP', 'PMA', 'Sala'], 'CECOP')}</select></label>
        <label class="campo"><span>Prioridad</span><select name="prioridad">${opciones(['Rutina', 'Urgente', 'Emergencia'], 'Rutina')}</select></label>
        <label class="campo ancho"><span>Mensaje</span><input name="texto" required maxlength="500" /></label>
        <div class="acciones"><button class="btn btn--prim" type="submit">Enviar mensaje</button></div></form></div>` : ''}
      <div class="dos"><div class="caja"><div class="caja__cab"><h3>Diario de operaciones</h3></div><ul class="lista crono-lista" data-region="diario">${A.d.diario.map((x) => `<li><div class="lin"><span class="tabular tenue">${hora(x.hora)}</span><span class="clase c-${cls(x.clase)}">${esc(x.clase)}</span><span class="tenue crece">${esc(x.origen || '')}${x.destino ? ` → ${esc(x.destino)}` : ''}</span></div><p>${esc(x.texto)}</p></li>`).join('') || '<li class="vacio">Sin anotaciones.</li>'}</ul></div>
      <div class="caja"><div class="caja__cab"><h3>Mensajes</h3></div><ul class="lista" data-region="mensajes">${msjs.map((m) => `<li class="msj-${cls(m.prioridad)}"><div class="lin"><span class="tabular tenue">${hora(m.hora)}</span><strong>${esc(m.de)} → ${esc(m.para)}</strong>${m.prioridad !== 'Rutina' ? `<span class="estado e-${cls(m.prioridad)}">${esc(m.prioridad)}</span>` : ''}</div><p>${esc(m.texto)}</p></li>`).join('') || '<li class="vacio">Sin mensajes.</li>'}</ul></div></div>`;
  },
};

// ---------------------------------------------------------------- acciones
function enganchar(p) {
  const dsp = dispActual();
  document.querySelectorAll('[data-nivel]').forEach((b) => b.addEventListener('click', async () => {
    const n = Number(b.dataset.nivel); if (n === dsp.nivel) return;
    if (!confirm(`¿Declarar ${NIVELES[n][1]}? Se avisará a la sala y quedará en el diario.`)) return;
    if (await intenta(() => A.motor.rpc('decidir_situacion', { p_dispositivo: A.disp, p_nivel: n }), `${NIVELES[n][1]} declarada`)) {
      await intenta(() => A.motor.crear('diario', { dispositivo_id: A.disp, clase: 'Decisión', texto: `Se declara la ${NIVELES[n][1]}.`, origen: A.usuario.nombre }));
      A.nivelVisto = n; await recargarTodo();
    }
  }));
  document.getElementById('guardar-objetivos')?.addEventListener('click', async () => {
    const t = document.getElementById('objetivos').value.trim();
    if (await intenta(() => A.motor.rpc('decidir_situacion', { p_dispositivo: A.disp, p_objetivos: t }), 'Objetivos guardados')) { document.activeElement?.blur(); await recargarTodo(); }
  });
  document.querySelectorAll('[data-filtro]').forEach((b) => b.addEventListener('click', () => { A.filtroInc = b.dataset.filtro; actualizar(); }));
  document.querySelectorAll('[data-abrir]').forEach((b) => b.addEventListener('click', () => { const id = Number(b.dataset.abrir); A.abierta = A.abierta === id ? null : id; actualizar(); }));
  document.querySelectorAll('[data-emitir]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('¿Aprobar y emitir este comunicado?')) return;
    if (await intenta(() => A.motor.cambiar('comunicados', Number(b.dataset.emitir), { estado: 'Emitido' }), 'Comunicado emitido')) await recargarTodo();
  }));
  document.getElementById('encuadrar')?.addEventListener('click', encuadrar);
  const fc = document.getElementById('f-com');
  fc?.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const modo = ev.submitter?.value || 'borrador';
    const fila = { dispositivo_id: A.disp, ...Object.fromEntries([...new FormData(fc)].filter(([k, v]) => k !== 'modo' && String(v).trim()).map(([k, v]) => [k, String(v).trim()])) };
    if (modo === 'emitir' && !confirm('¿Emitir el comunicado ahora?')) return;
    const c = await intenta(() => A.motor.crear('comunicados', fila), modo === 'emitir' ? null : 'Borrador guardado');
    if (c && modo === 'emitir') await intenta(() => A.motor.cambiar('comunicados', c.id, { estado: 'Emitido' }), 'Comunicado emitido');
    if (c) { fc.reset(); document.activeElement?.blur(); await recargarTodo(); }
  });
  const fd = document.getElementById('f-diario');
  fd?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fila = { dispositivo_id: A.disp, origen: A.usuario.nombre, ...Object.fromEntries([...new FormData(fd)].filter(([, v]) => String(v).trim()).map(([k, v]) => [k, String(v).trim()])) };
    if (await intenta(() => A.motor.crear('diario', fila), 'Anotado en el diario')) { fd.reset(); document.activeElement?.blur(); await recargarTodo(); }
  });
  const fm = document.getElementById('f-msj');
  fm?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fila = { dispositivo_id: A.disp, de: A.usuario.nombre.slice(0, 40), ...Object.fromEntries([...new FormData(fm)].map(([k, v]) => [k, String(v).trim()])) };
    if (await intenta(() => A.motor.crear('mensajes', fila), 'Mensaje enviado')) { fm.reset(); document.activeElement?.blur(); await recargarTodo(); }
  });
}

// ---------------------------------------------------------------- mapa
const icono = (html) => L.divIcon({ className: '', html, iconSize: null });
function montarMapa() {
  const el = document.getElementById('a-mapa'); if (!el || !window.L) return;
  A.mapa = L.map(el);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(A.mapa);
  A.capas = { zonas: L.layerGroup().addTo(A.mapa), inc: L.layerGroup().addTo(A.mapa), rec: L.layerGroup().addTo(A.mapa) };
  actualizarMapa(); encuadrar();
}
function destruirMapa() { if (A.mapa) { A.mapa.remove(); A.mapa = null; A.capas = null; } }
function actualizarMapa() {
  if (!A.mapa) return;
  Object.values(A.capas).forEach((g) => g.clearLayers());
  for (const s of A.d.sitac.filter((x) => x.visible && x.geometria?.type !== 'Point')) L.geoJSON(s.geometria, { style: { color: s.simbolo === 'Zona caliente' ? '#EF4E4E' : s.simbolo === 'Sector' ? '#A07CFF' : '#FF6B00', weight: 2, dashArray: '6 6', fillOpacity: 0.06 } }).bindPopup(esc(s.nombre || s.simbolo)).addTo(A.capas.zonas);
  for (const i of A.d.incidencias.filter((x) => x.lat != null && x.estado !== 'Cerrada')) L.marker([i.lat, i.lng], { icon: icono(`<span class="mk mk--inc p${i.prioridad}"><span>${i.prioridad}</span></span>`), title: `${codInc(i)} · ${i.lugar}` }).bindPopup(`<strong>${codInc(i)} · ${esc(i.tipo)}</strong><br>${esc(i.lugar)}`).addTo(A.capas.inc);
  for (const r of A.d.recursos.filter((x) => x.lat != null)) L.marker([r.lat, r.lng], { icon: icono(`<span class="mk mk--rec" data-estado="${esc(r.estado)}">${esc(r.indicativo)}</span>`), title: r.indicativo }).bindPopup(`<strong>${esc(r.indicativo)}</strong> · ${esc(r.servicio)}<br>${esc(r.estado)}`).addTo(A.capas.rec);
}
function encuadrar() {
  if (!A.mapa) return;
  const pts = [...A.d.recursos, ...A.d.incidencias.filter((i) => i.estado !== 'Cerrada')].filter((x) => x.lat != null).map((x) => [x.lat, x.lng]);
  if (pts.length) A.mapa.fitBounds(pts, { padding: [30, 30], maxZoom: 16 }); else A.mapa.setView([40.2, -3.7], 6);
}

async function salir() { A.desconectar?.(); destruirMapa(); await A.motor.salir(); A.usuario = null; pantallaAcceso(); }
setInterval(() => document.querySelectorAll('[data-desde]').forEach((el) => { el.textContent = dur(seg(el.dataset.desde)); }), 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && A.usuario && A.disp) recargarTodo(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { /* funciona igual sin él */ });

(async () => {
  try { A.motor = await crearMotor(); A.usuario = await A.motor.sesion(); }
  catch (e) { $app.innerHTML = `<p class="vacio">No se pudo iniciar: ${esc(e.message)}</p>`; return; }
  if (A.usuario) await arrancar(); else pantallaAcceso();
})();
