# setcraft

Generador de sesiones de DJ para preparar en casa una sesión de una duración dada, con sus fases.

**Estado:** en construcción. Hoy funciona lo que sigue, en español e inglés, en escritorio y en móvil.

- **Acceso:** el propietario entra con Spotify, invita con enlaces de un solo uso y puede retirar el acceso; cada persona puede salir del dispositivo y borrar sus datos, y si quita el permiso en Spotify se borran solos en un plazo de 5 días. La política de privacidad (`/privacidad`) y las condiciones de uso (`/condiciones`) son públicas, se aceptan al entrar y se enlazan desde «Cuenta».
- **Crear:** la sesión es una frase («…una sesión de 60 minutos de house a 126 BPM…») en la que cada dato es un botón que abre su control: al lado en escritorio, en una hoja inferior en el móvil. Eliges perfil (house y tech house, o techno), duración, BPM, popularidad (baja, media o alta), minutos por canción y si vuelven canciones de tus otras sesiones; quitas fases y cambias la parte, el BPM y la popularidad de cada una; y cambias los artistas de referencia de cada perfil (entre 3 y 20), que son de donde salen las canciones, buscándolos en Spotify. Puedes elegir hasta 20 canciones imprescindibles, que entran sí o sí. Recibes una propuesta repartida en fases, que queda guardada.
- **Sesión:** la gráfica de energía y BPM de toda la sesión, que se recorre y abre sus canciones; las fases en tarjetas, una abierta cada vez, y la ficha de cada canción. Un panel de cinco pestañas (Revisar, Tempo, Tonos, Artistas y Exportar) reúne lo que hay que mirar, los cambios de BPM, las tonalidades, los artistas y lo que irá a la lista. En escritorio cabe sin desplazar la página; en el móvil tiene dos páginas, «Fases y canciones» y «Análisis», y las canciones se pasan deslizando.
- **Cambiarla:** fijas canciones, las quitas (o quitas un hueco) con «Deshacer» y las mueves arrastrando, con el teclado o desde «Más acciones»; lo que mueves queda fijado y las transiciones y la gráfica se recalculan. Cambias una canción, o rellenas un hueco, por una de tres alternativas de los artistas de la sesión (con «Ver otras tres»), y regeneras lo no fijado (las imprescindibles tampoco cambian). Puedes añadir una imprescindible a una sesión ya creada (desde los tres puntos o desde un hueco): rellena un hueco o alarga la sesión, sin quitar nada. La sesión se puede renombrar y borrar; al borrarla, sus canciones quedan libres para las siguientes.
- **Votos:** «Me gusta» o «No me gusta» en una canción de una sesión cambia lo que se propone después (también, menos, de otras canciones de su artista). No excluye nada: para eso están los vetos. Se quitan desde la ficha o desde «Cuenta».
- **Vetos y correcciones:** una canción o un artista vetado sale de esa sesión, también si estaba fijada, y no se vuelve a proponer hasta que quites el veto en «Cuenta». El BPM y la tonalidad de una canción se corrigen, o se escriben si faltan: solo te afecta a ti, vale en todas tus sesiones y se puede volver a los datos originales, también desde «Cuenta».
- **Exportar:** a una lista privada de Spotify, que se actualiza con confirmación (la sesión avisa si ha cambiado desde que se exportó) o se crea de nuevo si la borraste; los huecos no se exportan. La exportación solo está probada contra un Spotify simulado: **falta probarla con una cuenta real**.
- **Apariencia:** tema claro, oscuro o el del sistema y transparencias, guardados en la cuenta. Con «reducir movimiento» en el sistema no hay animaciones; sin él, lo nuevo entra con un desplazamiento corto, las fases cambian de tamaño al abrirlas, las filas se apartan al arrastrar y, al crear una sesión, las fases viajan de «Crear» a la sesión en los navegadores con View Transitions.

## El problema

Preparar una sesión obliga a elegir canciones que encajen en estilo, BPM y popularidad, repartirlas en fases (calentamiento, subida, pico, cierre) y ordenarlas para que las transiciones funcionen. setcraft busca proponer ese reparto, dejar editarlo y llevarlo a una lista privada de Spotify para mezclarlo con rekordbox. Es una herramienta personal, para su propietario y hasta 5 amigos, que es lo que Spotify admite en una app sin empresa detrás.

## Lo que demuestra

- **Motor de sesiones puro y repetible:** sin base de datos ni red; la misma semilla y las mismas canciones dan la misma sesión, y con él se buscan las alternativas y se rehace lo no fijado. Reparte las fases, no repite canciones ni versiones, separa al mismo artista, nunca propone saltos de más del 6 % y explica cada hueco.
- **Integración con una API que limita:** ReccoBeats validada con Zod, dos peticiones a la vez, respeto de `Retry-After`, plazo total con resultado parcial y catálogo que caduca a los 30 días, compartido entre usuarios.
- **Acceso con OAuth hecho a mano:** Authorization Code con PKCE y `state`, intercambio en el servidor. El navegador nunca recibe los tokens de Spotify. El token caducado se renueva en el servidor, una sola vez aunque lleguen peticiones a la vez; si Spotify da el permiso por terminado, se pide entrar de nuevo, y las sesiones siguen ahí mientras la tarea diaria no haya borrado la cuenta.
- **Exportación que se puede repetir:** el identificador de la lista se guarda nada más crearla, así que reintentar tras un fallo a medias completa la misma, y dos peticiones a la vez no crean dos. Ante un 429 espera `Retry-After` si es corto, y si se ha agotado el cupo no insiste.
- **Tarea diaria que borra con cuidado:** Spotify no avisa cuando alguien retira el permiso, así que un cron de Vercel renueva cada uno y borra la cuenta tras tres días de rechazo. No toca al propietario ni las autorizaciones caducadas, no borra nada si varias fallan y ninguna funciona, y se puede repetir o solapar sin efectos.
- **Invitaciones sin carreras:** un enlace sirve una vez y nunca hay más de 5 plazas, también con peticiones simultáneas (bloqueo de transacción en PostgreSQL). El código va tras `#`, así que no llega a los registros del servidor, y solo se guarda su HMAC.
- **Datos protegidos:** tokens cifrados con AES-256-GCM, una clave derivada por uso, sesión web en cookie `HttpOnly` y guardada solo como HMAC, borrado completo desde la app.
- **Defensas de la API:** comprobación de `Origin` en las escrituras, límites de intentos de acceso y, por persona, de sesiones, búsquedas y artistas añadidos en PostgreSQL (las funciones serverless no comparten memoria), CSP estricta y registros sin tokens ni datos personales. En producción, el firewall de Vercel admite 100 peticiones por minuto a `/api` desde cada IP y responde 429 a las que sobran; la web estática no cuenta.
- **Entrega continua:** fusionar en `main` prueba, aplica Terraform, migra, publica y comprueba. El plan que borre o recree la base de datos o el proyecto se frena.
- **Pruebas contra lo que se publica:** Vitest con PostgreSQL real; Playwright, en móvil y escritorio, sobre la función empaquetada, con Spotify y ReccoBeats simulados.

## Arquitectura

Monorepo pnpm, TypeScript de punta a punta.

| Parte | Qué es |
| --- | --- |
| `apps/web` | Vue 3, Vite, Pinia, Vue Router, vue-i18n (español e inglés) y Tailwind |
| `apps/api` | Express 5, Zod, Drizzle y PostgreSQL |
| `packages/shared` | Esquemas Zod del contrato entre la web y la API |
| `infra/` | Terraform: Neon y Vercel |

La API es un monolito modular (`identity`, `catalog`, `sets`, `export`). Cada módulo se importa solo por su índice, y una regla de lint propia lo impide de otro modo. Spotify queda detrás de tres interfaces (`MusicService`, `MusicPlaylists` y `MusicTracks`) y el catálogo, detrás de otras tres (`CandidateSource`, `TrackFeatures` y `TrackLookup`).

## Decisiones

| Decisión | Motivo |
| --- | --- |
| Monolito modular con puertos solo para lo externo | Ligero ahora y sin reescribir si crece |
| Spotify solo en los bordes; de él se guardan solo identificadores | No da BPM ni tonalidad a apps personales y su política restringe analizar su contenido |
| Títulos, artistas, BPM y tonalidad de ReccoBeats, guardados | Es la fuente del BPM y el motor necesita los títulos para no repetir versiones; se asume que sus metadatos proceden de Spotify |
| Web y API en el mismo dominio | Cookie de primera parte y sin CORS |
| Vercel y Neon en plan gratuito | Coste cero, para uso no comercial |
| Infraestructura en Terraform y despliegue solo desde CI | Repetible, y nada se publica sin pasar las pruebas |

## Arrancar en local

Requisitos: Node 24 (la versión de producción), pnpm 12 y Docker con Compose (por ejemplo, Colima).

```sh
pnpm install
pnpm dev
```

Arranca PostgreSQL 17 en Docker, aplica las migraciones y levanta la API y la web en <http://127.0.0.1:5173>. No hace falta configurar nada. Usa `127.0.0.1` y no `localhost`, que Spotify no admite.

Exportar pide los permisos `playlist-modify-private` y `playlist-read-private` (este, para saber si borraste la lista). Quien entró antes de que se pidiera el segundo tiene que volver a entrar para exportar; sus sesiones se conservan.

Crear sesiones usa la API pública de [ReccoBeats](https://reccobeats.com), sin clave. La primera de cada perfil carga su catálogo y tarda unos segundos, y añadir un artista carga el suyo. Buscar artistas o canciones usa Spotify, así que necesita la entrada configurada.

Los datos del catálogo caducan a los 30 días. Las peticiones a `/api/sets` borran, por lotes y como mucho una vez por hora en cada instancia, las canciones caducadas que no usa ninguna sesión, veto, voto ni corrección; las usadas se vuelven a pedir al abrir la sesión, los vetos, los votos o las correcciones. En producción, además, la tarea diaria borra las caducadas sin uso.

### Tarea diaria

`GET /api/cron/daily`, a las 04:00 UTC (Vercel puede retrasarla dentro de esa hora), solo en producción y con `Authorization: Bearer $CRON_SECRET`; sin ese secreto responde 401.

1. Renueva el permiso de Spotify de cada persona. Si Spotify lo da por terminado (`invalid_grant`), lo anota; si sigue así tres días después, borra la cuenta. Volver a entrar o una renovación correcta quitan la marca.
2. No borra al propietario ni las autorizaciones que han caducado o caducan en una semana. Si dos o más cuentas nuevas fallan y ninguna se renueva, no marca ni borra nada.
3. Borra las canciones caducadas sin uso.
4. Guarda en `cron_runs` la fecha y los recuentos de las últimas 30 ejecuciones. Los registros de Vercel solo duran una hora.

Si cambias `APP_SECRET`, los permisos guardados no se pueden leer: quien no vuelva a entrar no se borra solo. Si cambias `SPOTIFY_CLIENT_ID`, todos los permisos anteriores dejan de valer: que todos vuelvan a entrar antes de tres días, o sus cuentas se borrarán.

En local no hace falta: para probarla, define `CRON_SECRET` (16 caracteres o más) en `.env`.

Para usar otra base de datos, copia `.env.example` a `.env` y define `DATABASE_URL`. Los tests no la usan.

### Entrar con Spotify

Sin configurar, la app arranca y el acceso indica que no está disponible. Para entrar en local, define en `.env`:

- `SPOTIFY_CLIENT_ID`: el «Client ID» de tu app en el [panel de Spotify](https://developer.spotify.com/dashboard), con `http://127.0.0.1:5173/api/auth/callback` como «Redirect URI».
- `OWNER_SPOTIFY_ID`: tu ID de usuario de Spotify. Tu cuenta debe estar además en los usuarios de la app del panel. Si la cambias, los datos del propietario anterior se borran cuando entra el nuevo.
- `APP_SECRET`: al menos 32 caracteres aleatorios (`openssl rand -base64 48`). Al cambiarlo, todos tienen que volver a entrar.
- `PUBLIC_URL`: `http://127.0.0.1:5173`.

### Invitar

En «Invitaciones», que solo ve el propietario, crea un enlace con un apodo y envíalo: se muestra una sola vez, sirve una vez y caduca a los 7 días. Hay 5 plazas entre personas e invitaciones pendientes, que es lo que admite Spotify además del propietario.

La cuenta de cada persona debe estar además en los usuarios de la app del [panel de Spotify](https://developer.spotify.com/dashboard). Si alguien borra sus datos, aparece como «Se fue»: quita también su cuenta allí.

Si alguien lo intenta antes de estar añadido, Spotify rechaza su cuenta y la invitación no se gasta. Aparece un número junto a «Invitaciones» y, en su tarjeta, la fecha del último intento: pídele el nombre y el correo de su cuenta, añádela en el panel, pulsa «Ya la he añadido» y dile que vuelva a abrir su enlace. El número se actualiza al cargar la app o la lista.

«Retirar acceso» borra al momento a la persona, sus tokens, sus accesos web y su invitación, y libera la plaza; para volver necesita otra invitación. Su cuenta se quita aparte en el panel.

## Comprobaciones

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm exec playwright install chromium   # solo la primera vez
pnpm e2e
```

`pnpm test` y `pnpm e2e` arrancan la base de datos local si no hay `DATABASE_URL`, ignoran `.env` y se niegan a usar una base que no esté en tu equipo. La base se detiene con `docker compose down`.

## Producción

Vercel (web y API en el mismo dominio) y Neon (PostgreSQL 17, Fráncfort), en sus planes gratuitos. Terraform (1.17) define ambos en `infra/`: `modules/database` es Neon y `modules/hosting` es Vercel.

### Cómo se despliega

Al fusionar un pull request en `main`, el workflow `Deploy` (`.github/workflows/deploy.yml`):

1. Ejecuta las comprobaciones de la CI. Si fallan, no toca producción.
2. Calcula el plan de Terraform y lo aplica sin pedir aprobación: la revisión es la del pull request. Si el plan borra o recrea el proyecto de Vercel o el de Neon, falla antes de aplicar nada y nombra el recurso.
3. Aplica las migraciones, prepara el rol de la API (`setcraft_app`) y comprueba que entra por el pooler, construye, publica en Vercel y comprueba `/`, `/api/health` y el inicio de login. Si algo no responde bien, la ejecución falla.

### Roles de la base de datos

| Rol | Quién lo usa | Qué puede hacer |
| --- | --- | --- |
| `setcraft` | Las migraciones | Es el dueño: crea, cambia y borra tablas |
| `setcraft_app` | La API publicada | Lee y escribe en las tablas de `public`, también las de migraciones futuras. No crea, cambia, vacía (`TRUNCATE`) ni borra tablas, ni crea tablas temporales |

El rol `setcraft_app` lo crea por SQL cada publicación (`apps/api/src/db/app-role.ts`), porque los roles creados desde la API o la consola de Neon entran en `neon_superuser`. Su contraseña es el SHA-256 de `setcraft_app:<contraseña del dueño>`: la calculan igual `scripts/deploy.sh` y Terraform, y no hay ningún secreto más que guardar.

Vercel no publica por su cuenta (`vercel.json`), tampoco vistas previas. Las migraciones deben ser compatibles hacia atrás: se aplican mientras la versión anterior sigue publicada. `Deploy` también se puede lanzar a mano sobre `main`, desde la pestaña Actions. Solo toca producción desde el último commit de `main`: repetir («Re-run») una ejecución antigua falla.

Para borrar o recrear uno de esos dos proyectos a propósito, lanza `Deploy` a mano sobre `main` marcando `allow_destroy` (un `push` nunca lo permite). Mientras no se haga o se corrija el código, cada fusión fallará en ese paso. El proyecto de Neon tiene además `prevent_destroy` en `infra/modules/database`: mientras siga ahí, Terraform rechaza el plan aunque se marque `allow_destroy`.

Tras un [Instant Rollback](https://vercel.com/docs/instant-rollback) en Vercel, los despliegues nuevos no se asignan solos al dominio hasta deshacerlo (promoviendo otro despliegue).

### Primera puesta en marcha y cambio de claves

```sh
./scripts/setup-wizard.sh
```

Necesita Terraform, `jq`, `curl` y `gh` con la sesión iniciada. Antes, crea a mano en Neon un proyecto aparte para el estado de Terraform y ten a mano su cadena de conexión directa. El asistente:

- Pide las claves de Neon y Vercel y esa cadena una sola vez, y las guarda en el llavero de macOS, nunca en un archivo (`./scripts/setup-wizard.sh --olvidar-claves` las borra; sin macOS se piden cada vez).
- Si el nuevo backend está vacío, le copia (tras preguntar) el estado que hubiera en `~/.config/setcraft/terraform/`; si ya tiene recursos, no lo toca. Después enseña el plan. No aplica nada.
- Guía el alta de la app de Spotify.
- Crea en GitHub el entorno `production` (solo `main`), sube los secretos y las variables, lanza `Deploy` y espera.

El token de Vercel debe tener como «Scope» el equipo y todos sus proyectos: limitado a un solo proyecto, Terraform falla con `team_unauthorized`.

Hasta la primera ejecución del asistente, el workflow falla en el plan porque faltan los secretos, y no publica nada.

Para cambiar una clave (por ejemplo, cuando caduque el token de Vercel): `--olvidar-claves` y vuelve a ejecutar el asistente. Para cambiar un ajuste, edita la variable del entorno `production` en GitHub o vuelve a ejecutar el asistente (en los opcionales, `-` borra el valor). El asistente parte de las variables de GitHub: prevalecen sobre lo guardado en tu equipo.

| En el entorno `production` | Nombres |
| --- | --- |
| Secretos | `NEON_API_KEY`, `VERCEL_API_TOKEN`, `TF_STATE_CONN_STR`, `OWNER_SPOTIFY_ID` |
| Variables | `SPOTIFY_CLIENT_ID`, `PROJECT_NAME`, `VERCEL_TEAM`, `PRODUCTION_DOMAIN`, y si hacen falta `NEON_ORG_ID`, `DATABASE_URL_VERSION`, `APP_SECRET_VERSION`, `REPOSITORY`, `NEON_REGION`, `VERCEL_REGION` |

- El estado de Terraform está en el esquema `setcraft` del proyecto de Neon aparte, con bloqueo. No guarda la contraseña de la base: la cadena de conexión pasa de Neon a Vercel sin escribirse. Si pierdes ese proyecto hay que importar los recursos; conserva el archivo local como copia.
- Si cambias la contraseña del rol `setcraft` en Neon, cambia también la de `setcraft_app`: sube la variable `DATABASE_URL_VERSION` (por defecto 2) antes de publicar nada más, lanza `Deploy` y conserva ese valor. La web ya publicada se queda sin base de datos entre el cambio del rol y la publicación. Sin subir la variable, se queda así también después.
- Terraform genera `APP_SECRET` y lo envía a Vercel sin guardarlo en el estado. Para cambiarlo, sube `APP_SECRET_VERSION` (por defecto 1), lanza `Deploy` y conserva ese valor.
- Terraform genera `CRON_SECRET` y lo envía a Vercel sin guardarlo en el estado. Para cambiarlo, sube `value_wo_version` en `infra/modules/hosting` y fusiona.
- El límite de peticiones está en `infra/modules/hosting`. Vercel lleva la cuenta por separado en cada región, y quienes comparten IP comparten el límite. El plan gratuito admite una sola regla, y Terraform sustituye toda la configuración del firewall del proyecto: las reglas creadas a mano en el panel se pierden.
- Quien controle `main` o tu cuenta de GitHub controla Neon y Vercel.
- A mano, en Vercel: acceso de su app de GitHub al repositorio y exclusión del uso de datos para entrenar IA.
