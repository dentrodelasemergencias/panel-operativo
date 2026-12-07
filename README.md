# Panel operativo · versión 2

Panel web para la gestión operativa de emergencias en una central de despacho, un CECOP y un PMA:

- **Despacho:** alta rápida de incidencias (tecla `N`), tipificación, cola de pendientes, asignación de recursos ordenados por distancia, estados por fases con cronómetros y tiempos de respuesta automáticos.
- **Mapa · SITAC:** recursos e incidencias en directo, líneas de asignación, sectores, zonas y símbolos de PMA (triaje, nido de ambulancias, área base, accesos…).
- **CECOP:** situación operativa (0 a 3), plan activado, dirección, objetivos, organismos, diario de operaciones y comunicados.
- **PMA:** organigrama de mando, sectores, triaje y evacuación de víctimas sin filiación.
- **Comunicaciones:** registro de mensajes con prioridad, malla de canales (DMR, TETRA, analógico, telefonía) y directorio.
- **Registros:** incidencias con tiempos, recursos, víctimas, bitácora inalterable e informe imprimible en PDF.
- **Web móvil de unidades (`movil.html`):** cada ambulancia o equipo ve su servicio, cambia de estado con botones grandes, abre la ruta y envía su posición GPS.

## Modo demostración

Mientras `config.js` no tenga los datos de Supabase, el panel funciona con un simulacro ficticio guardado solo en el navegador. Cuentas (contraseña `demo1234`): `coordinacion@demo.es`, `operador@demo.es`, `consulta@demo.es` y `unidad@demo.es` (web móvil, unidad SVB-2).

## Roles

| Rol | Puede |
|---|---|
| Coordinación (jefe de sala) | Todo: dispositivos, situación operativa, flota, usuarios y vínculo de cuentas móviles |
| Operador de sala | Despacho, SITAC, CECOP, PMA y comunicaciones |
| Consulta | Ver todo en directo, sin cambiar nada |
| Unidad móvil | Solo la web móvil: su servicio, sus estados y su posición. No lee ninguna tabla |

Nadie puede borrar registros. Todos los cambios quedan en la bitácora con usuario y hora (salvo los movimientos de GPS, que van a una tabla de recorridos aparte).

## Datos de pacientes

El panel **no admite filiaciones**. Cada víctima se registra solo por su número de tarjeta de triaje, color, hora, sector y destino. No hay campos para nombre, DNI, teléfono, edad ni diagnóstico.

## Puesta en marcha con Supabase

1. En **SQL Editor**, ejecutar `supabase/esquema.sql` y después `supabase/002_central_cecop_pma.sql` (se pueden repetir sin daño).
2. En **Authentication → Sign In / Providers**, desactivar **Allow new users to sign up**.
3. En **Authentication → URL Configuration**, poner como *Site URL* la dirección del panel.
4. Invitar a cada persona o unidad en **Authentication → Users → Add user → Send invitation**. Su cuenta aparece desactivada en **Usuarios** del panel: el coordinador le da el rol y la activa.
5. Para las unidades: en **Recursos → Cuenta móvil**, vincular la cuenta al recurso de cada dispositivo.
6. En `config.js`, la *Project URL* y la clave **publicable** (`sb_publishable_…`). Nunca la clave secreta.

## Antes de usarlo en una emergencia real

- **Plan gratuito de Supabase:** el proyecto se pausa tras una semana sin actividad y no tiene copias de seguridad diarias ni garantía de disponibilidad. Sirve para pruebas y simulacros, no para una sala real. Para uso real: plan de pago o servidor propio.
- **Administración pública:** el sistema debe cumplir el Esquema Nacional de Seguridad (ENS) según su categoría, con análisis de riesgos, registro de actividades de tratamiento y, previsiblemente, evaluación de impacto. Revisar con el responsable de seguridad y el delegado de protección de datos.
- **Doble factor (TOTP)** para coordinadores y operadores.
- **GPS de las unidades:** solo se envía con la web abierta y la pantalla encendida. No sustituye a un sistema de localización de flota (AVL) ni al GPS de las radios.
- **Procedimiento alternativo en papel** (tarjetas de triaje, hoja de control y libro de radio) por si falla la red o el panel.
- **Mapa:** las teselas públicas de OpenStreetMap son para uso ligero; para uso intensivo, contratar un proveedor de mapas.

## Archivos

- `index.html`, `app.js`, `estilos.css`: consola de sala.
- `movil.html`, `movil.js`: web de las unidades.
- `datos.js`: conexión con Supabase y motor de demostración.
- `config.js`: nombre, entidad y datos de conexión.
- `supabase/esquema.sql` y `supabase/002_central_cecop_pma.sql`: base de datos, permisos, disparadores y funciones de la web móvil.
- Pruebas: 26 + 42 comprobaciones de permisos en PostgreSQL y 51 pruebas de navegador (despacho, móvil, SITAC, PMA, CECOP, comunicaciones, informe, roles y accesibilidad).
