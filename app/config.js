/* config.js — credenciales públicas del proyecto de Supabase.

   Estos dos valores están pensados para ir en el código de una web pública:
   la seguridad NO depende de ocultarlos, depende de las políticas RLS que
   crea schema.sql (sin sesión iniciada no se lee ni se escribe nada).

   Rellénalos con lo que aparece en:
     Supabase → Project Settings → API
       · Project URL        → SUPABASE_URL
       · anon / public key  → SUPABASE_ANON_KEY
         (en los paneles nuevos se llama "publishable key")

   NUNCA pongas aquí la service_role key: esa sí es secreta y se salta RLS. */
window.APP_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: ""
};
