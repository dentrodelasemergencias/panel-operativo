// Configuración del panel. Es el único archivo que hay que tocar para ponerlo en marcha.
//
// · Mientras supabaseUrl esté vacío, el panel funciona en MODO DEMOSTRACIÓN: datos ficticios
//   guardados solo en este navegador, con usuarios de prueba. Sirve para formación y para probarlo.
// · Para el uso real, pega aquí la «Project URL» y la «anon public key» de Supabase
//   (Project Settings → API). Esa clave es pública por diseño: la seguridad la ponen
//   los permisos de la base de datos (supabase/esquema.sql). NUNCA pongas aquí la «service_role».
export const config = {
  nombre: 'Panel operativo',
  entidad: 'Dentro de las Emergencias',            // nombre de la entidad responsable del dispositivo y de los datos
  supabaseUrl: 'https://nopjopvfhrnzdeupucvv.supabase.co',
  web: 'https://dentrodelasemergencias.github.io/web-dde/',   // enlace «volver a la web» y textos legales
  supabaseAnonKey: 'sb_publishable_cMxaesCFijafKTjQxOqmvQ_xjXIJejt',
};
