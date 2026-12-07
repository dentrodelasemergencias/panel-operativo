# Panel operativo

Panel web para coordinar dispositivos de emergencias: situación táctica sobre mapa (SITAC), recursos, incidencias, asistencias por triaje sin filiación, bitácora automática y flota (vehículos, ITV, seguro y repostajes).

- **Demostración:** mientras `config.js` no tenga los datos de Supabase, el panel funciona con datos ficticios guardados solo en el navegador de quien lo abre. Cuentas de prueba: `coordinacion@demo.es`, `operador@demo.es` y `consulta@demo.es`, contraseña `demo1234`.
- **Uso real:** usuarios, contraseñas, permisos y datos en Supabase (servidores en la UE). La seguridad no depende de este código, que es público: la base de datos solo deja a cada usuario hacer lo que su rol permite.

## Qué hace cada rol

| Rol | Puede |
|---|---|
| Coordinador | Todo: crear y cerrar dispositivos, dar de alta vehículos, gestionar usuarios desde Supabase |
| Operador | Recursos, incidencias, asistencias, SITAC y repostajes |
| Consulta | Ver todo, sin modificar nada |

Nadie puede borrar registros desde el panel, y todos los cambios quedan en la bitácora con usuario y hora.

## Datos de pacientes

El panel **no admite filiaciones**. Cada paciente se registra solo por el número de su tarjeta de triaje, el color, la hora y el destino. El campo de tarjeta rechaza espacios y nombres, y no hay campos para nombre, DNI, teléfono, edad ni diagnóstico. En las descripciones de las incidencias tampoco deben escribirse datos personales.

## Puesta en marcha con Supabase

1. Crear una cuenta en <https://supabase.com> y un proyecto en la región **Europa (Frankfurt o París)**.
2. En el proyecto, ir a **SQL Editor → New query**, pegar el contenido de `supabase/esquema.sql` y pulsar **Run**.
3. En **Authentication → Providers → Email**, desactivar **Allow new users to sign up** para que nadie pueda registrarse por su cuenta.
4. Crear cada usuario en **Authentication → Users → Add user** (correo y contraseña) y darle perfil en **SQL Editor**:
   ```sql
   insert into perfiles (id, nombre, rol)
   select id, 'Nombre visible', 'coordinador' from auth.users where email = 'correo@entidad.es';
   ```
   Roles posibles: `coordinador`, `operador`, `consulta`. Para retirar el acceso: `update perfiles set activo = false where nombre = '...';`
5. En **Project Settings → API**, copiar la **Project URL** y la clave **anon public** en `config.js`. Nunca la clave `service_role`.
6. Recomendado: activar el doble factor (TOTP) para los coordinadores en **Authentication → Multi-Factor**.

## Antes de usarlo en un dispositivo real

- Definir la entidad responsable del tratamiento de datos y ponerla en `config.js` (`entidad`).
- Firmar el acuerdo de encargo de tratamiento (DPA) de Supabase.
- Revisar con un asesor de protección de datos el registro de actividades y la necesidad de una evaluación de impacto.
- Tener siempre un procedimiento alternativo en papel (tarjetas de triaje y hoja de control) por si falla la red o el panel.
- El mapa usa las teselas públicas de OpenStreetMap, pensadas para un uso ligero. Para uso intensivo, contratar un proveedor de mapas.

## Archivos

- `index.html`, `app.js`, `estilos.css`: la aplicación.
- `datos.js`: conexión con Supabase y motor de demostración.
- `config.js`: nombre, entidad y datos de conexión.
- `supabase/esquema.sql`: base de datos, permisos y bitácora (probado con 26 comprobaciones de permisos y 27 pruebas de la aplicación en navegador).
