# Panel operativo · versión 4

Panel web para la gestión operativa de emergencias en una central de despacho, un CECOP y un PMA:

- **Central (tipo 112):** recepción de llamada con cronómetro (tecla `N`), localización de la dirección que se marca sola en el mapa, tipificación, recursos recomendados por servicio y distancia, acuse de recibo de la unidad, tabla de seguimiento con tiempos y tablero de recursos agrupado por servicio (sanitario, bomberos, policía, Protección Civil, servicios municipales, mando y logística).
- **Mapa · SITAC:** recursos e incidencias en directo, líneas de asignación, sectores, zonas y símbolos de PMA (triaje, nido de ambulancias, área base, accesos…).
- **CECOP:** situación operativa (0 a 3), plan, dirección y objetivos; mapa y tabla de seguimiento de recursos por servicio; estadísticas; organismos, diario de operaciones y comunicados.
- **PMA:** mapa y recursos por sector, organigrama de mando y sectores; triaje y evacuación en un apartado plegable.
- **Estadísticas:** tiempos de gestión, activación, llegada y respuesta; incidencias por tipo y por hora; llegada media por servicio; actividad por recurso.
- **Comunicaciones:** registro de mensajes con prioridad, malla de canales (DMR, TETRA, analógico, telefonía) y directorio.
- **Informe PDF:** de cualquier dispositivo, abierto o cerrado (al cerrar uno se ofrece directamente), con datos generales, tiempos, gráficas, recursos, incidencias con todos sus tiempos, organización, cronología, comunicados, registro de mensajes y víctimas.
- **App de unidades (`movil.html`, instalable en el móvil):** cada recurso de calle ve su servicio y a los compañeros asignados, acusa recibo, cambia de estado, abre la ruta, ve el mapa, intercambia mensajes con la sala (con mensajes rápidos de petición de apoyo) y comparte su posición GPS. Al terminar cada servicio envía un **informe de intervención** (resultado, personas atendidas y observaciones) que la sala, el CECOP y las autoridades ven al momento y que entra en el informe PDF.
- **App de autoridades (`autoridad.html`, instalable):** para la dirección del plan (alcaldía, jefatura…). Ve en directo la situación, el mapa, las incidencias con los informes de las unidades y los recursos por servicio; declara la situación operativa (0 a 3) y los objetivos, anota decisiones y órdenes en el diario, aprueba y emite comunicados y envía mensajes al CECOP, al PMA o a la sala.

## Modo demostración

Mientras `config.js` no tenga los datos de Supabase, el panel funciona con un simulacro ficticio guardado solo en el navegador. Cuentas (contraseña `demo1234`): `coordinacion@demo.es`, `operador@demo.es`, `consulta@demo.es`, y para la app de unidades `unidad@demo.es` (SVB-2) y `policia@demo.es` (POL-2), y para la app de autoridades `autoridad@demo.es`.

## Roles

| Rol | Puede |
|---|---|
| Coordinación (jefe de sala) | Todo: dispositivos, situación operativa, flota, usuarios y vínculo de cuentas móviles |
| Operador de sala | Despacho, SITAC, CECOP, PMA y comunicaciones |
| Autoridad (dirección) | Situación operativa y objetivos, diario, comunicados y mensajes, desde su app; la consola, solo en lectura |
| Consulta | Ver todo en directo, sin cambiar nada |
| Unidad móvil | Solo la web móvil: su servicio, sus estados y su posición. No lee ninguna tabla |

Nadie puede borrar registros. Todos los cambios quedan en la bitácora con usuario y hora (salvo los movimientos de GPS, que van a una tabla de recorridos aparte).

## Datos de pacientes

El panel **no admite filiaciones**. Cada víctima se registra solo por su número de tarjeta de triaje, color, hora, sector y destino. No hay campos para nombre, DNI, teléfono, edad ni diagnóstico.

## Puesta en marcha con Supabase

1. En **SQL Editor**, ejecutar por orden `supabase/esquema.sql`, `supabase/002_central_cecop_pma.sql` `supabase/003_servicios_unidades.sql` y `supabase/004_autoridades_informes.sql` (se pueden repetir sin daño).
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
- **Mapa y direcciones:** las teselas y el buscador de direcciones públicos de OpenStreetMap (Nominatim) son para uso ligero (como máximo una búsqueda por segundo, sin autocompletado). Para una sala con mucho volumen, contratar un proveedor de mapas y geocodificación.

## Archivos

- `index.html`, `app.js`, `estilos.css`: consola de sala.
- `movil.html`, `movil.js`, `manifest.webmanifest`, `sw.js`: app de las unidades (instalable).
- `autoridad.html`, `autoridad.js`, `autoridad.webmanifest`: app de autoridades (instalable).
- `datos.js`: conexión con Supabase y motor de demostración.
- `config.js`: nombre, entidad y datos de conexión.
- `supabase/*.sql`: base de datos, permisos, disparadores y funciones de la app de unidades.
- Pruebas: 123 comprobaciones de permisos en PostgreSQL y 78 pruebas de navegador (central, app de unidades con GPS e informes, app de autoridades, CECOP, PMA, estadísticas, informe, avisos entre puestos, roles y accesibilidad).
- Seguridad: política de contenidos (CSP) en `index.html`, `movil.html` y `autoridad.html`. Si se cambia de proyecto de Supabase, hay que poner su dirección también ahí.
