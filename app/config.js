/* config.js — credenciales públicas del proyecto de Supabase.

   Estos dos valores están pensados para ir en el código de una web pública:
   la seguridad NO depende de ocultarlos, depende de las políticas RLS que
   crea schema.sql (sin sesión iniciada no se lee ni se escribe nada).
   La propia Supabase lo dice de la publishable key: "can be safely shared
   publicly" siempre que RLS esté activo.

   Dónde salen, por si hay que cambiarlos:
     Project URL      → Settings → Data API
     Publishable key  → Settings → API Keys

   NUNCA pongas aquí la secret key (sb_secret_...): esa se salta RLS. */
window.APP_CONFIG = {
  SUPABASE_URL: "https://hrbgkhpcjlyjmegoxkmv.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_8KzcSOFyYFRwZRX3UpagVg_IMnpqpAH"
};
