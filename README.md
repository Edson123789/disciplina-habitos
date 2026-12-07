# Disciplina · Seguimiento de hábitos

Rastreador mensual de hábitos y actividades. Página estática (sin build, sin dependencias
que instalar y sin CDN externo) con base de datos en Supabase, pensada para publicarse en GitHub Pages y
usarse desde cualquier dispositivo.

- Rejilla hábitos × días del mes, agrupada por semanas
- Gráfico de progreso diario en porcentaje
- Progreso por hábito con porcentaje, días cumplidos y rachas
- Objetivos del mes y notas
- Navegación entre meses (botones o flechas ← →)
- Tema oscuro y claro, responsive, accesible con teclado

## Puesta en marcha

### 1. Crear el proyecto en Supabase

1. [supabase.com](https://supabase.com) → **New project**.
2. Región recomendada desde Perú: **South America (São Paulo)**.
3. Cuando termine de aprovisionarse, abre **SQL Editor → New query**, pega el contenido
   de [`schema.sql`](schema.sql) y pulsa **Run**. Crea las tablas, los disparadores de
   `updated_at`, las políticas RLS y la publicación de tiempo real.

### 2. Configurar las credenciales

En **Project Settings → API** copia dos valores a [`app/config.js`](app/config.js):

| Valor en Supabase | Variable |
| --- | --- |
| Project URL | `SUPABASE_URL` |
| `anon` / `public` key (en paneles nuevos, *publishable key*) | `SUPABASE_ANON_KEY` |

Ambos son públicos por diseño: van en el código de una web abierta. La seguridad la
imponen las políticas RLS de `schema.sql`, que solo dejan ver y escribir las filas de la
persona que ha iniciado sesión.

> **Nunca** pongas aquí la `service_role` key: esa se salta RLS y sí es secreta.

### 3. Permitir el redireccionamiento

En **Authentication → URL Configuration**:

- **Site URL**: la URL de tu GitHub Pages, por ejemplo `https://usuario.github.io/disciplina/`
- **Redirect URLs**: añade esa misma URL

Sin esto, el enlace del correo no devuelve a la página.

### 4. Publicar

Sube el repositorio a GitHub y activa **Settings → Pages → Deploy from a branch**,
rama `main`, carpeta `/ (root)`. En un par de minutos la web queda en línea.

Para probar en local basta un servidor estático; `file://` no sirve porque el
inicio de sesión necesita un origen real:

```bash
python3 -m http.server 8080
# abre http://localhost:8080
```

Añade también `http://localhost:8080` a las *Redirect URLs* si quieres entrar en local.

## Cómo se entra

Inicio de sesión por **enlace mágico**: escribes tu correo, recibes un enlace de un solo
uso y al abrirlo quedas con sesión en ese dispositivo. No hay contraseñas que guardar.
Repite el proceso una vez en cada dispositivo.

## Estructura

```
index.html              Maquetado completo; los contenedores los rellena ui.js
schema.sql              Tablas, RLS y realtime para Supabase
app/config.js           URL y anon key del proyecto
app/vendor/supabase.js  Cliente de Supabase v2.120.0 (incluido: sin CDN externo)
app/styles.css          Sistema visual, temas claro/oscuro, responsive
app/logic.js            Cálculos puros: calendario, rachas, porcentajes, estadísticas
app/data-supabase.js    Acceso a datos, sesión y sincronización en tiempo real
app/ui.js               Integración: estado, render y eventos
```

`logic.js` y `ui.js` no saben nada de Supabase: hablan con la interfaz `window.AppData`.
Cambiar de backend es reemplazar un único archivo.

Para ver las pruebas de la capa de cálculo, abre la página con `?selftest=1` y mira la
consola.

## Modelo de datos

| Tabla | Clave | Contenido |
| --- | --- | --- |
| `habits` | `(user_id, id)` | nombre, emoji, color, orden, archivado |
| `marks` | `(user_id, month, habit_id)` | `days` jsonb: `{"1": true, "17": true}` |
| `months` | `(user_id, month)` | notas y objetivos del mes |
| `prefs` | `user_id` | tema |

Las marcas se agrupan por mes y hábito en lugar de una fila por día: un año de diez
hábitos son 120 filas, no 3 650.

## Plan gratuito

Todo el montaje está pensado para quedarse en el plan gratuito de forma indefinida, con
un solo usuario:

| | Límite gratuito | Uso real de esta app |
| --- | --- | --- |
| Base de datos | 500 MB | un año de 10 hábitos ≈ 120 filas, bastante menos de 1 MB |
| Tráfico saliente | 5 GB al mes | unos pocos MB |
| Usuarios activos | 50 000 al mes | 1 |
| Proyectos activos | 2 | 1 |
| GitHub Pages | gratis en repos públicos | — |

Supabase no pide tarjeta en el plan gratuito y no sube de plan solo: al llegar a un
límite restringe el uso, no cobra.

### La pausa por inactividad

El único punto a vigilar: **un proyecto gratuito se pausa tras 7 días sin actividad en la
base de datos**. Usando la app a diario nunca ocurre, y si ocurre se reactiva desde el
panel de Supabase (tarda un minuto en despertar).

Para no depender de eso, el repositorio incluye
[`.github/workflows/keep-alive.yml`](.github/workflows/keep-alive.yml): una consulta
mínima dos veces por semana que mantiene el contador a cero. Requiere guardar dos
secretos en **Settings → Secrets and variables → Actions**:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`

GitHub desactiva los flujos programados de un repositorio público tras 60 días sin
commits; si pasa, se reactivan con un clic en la pestaña *Actions*.
