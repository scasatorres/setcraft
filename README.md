# setcraft

Prepara sesiones de DJ por fases a partir de estilo, BPM y popularidad, y las exporta a Spotify. En construcción: por ahora el propietario puede entrar con Spotify, salir y borrar sus datos. El estado de la API y de la base de datos está en `/estado`.

## Arrancar en local

Requisitos: Node 24 (la versión de producción), pnpm 12 y Docker con Compose (por ejemplo, Colima).

```sh
pnpm install
pnpm dev
```

Arranca PostgreSQL 17 en Docker, aplica las migraciones y levanta la API y la web en <http://127.0.0.1:5173>. No hace falta configurar nada. Usa `127.0.0.1` y no `localhost`, que Spotify no admite.

Para usar otra base de datos, copia `.env.example` a `.env` y define `DATABASE_URL`. Los tests no la usan.

### Entrar con Spotify

Sin configurar, la app arranca y el acceso indica que no está disponible. Para entrar en local, define en `.env`:

- `SPOTIFY_CLIENT_ID`: el «Client ID» de tu app en el [panel de Spotify](https://developer.spotify.com/dashboard), con `http://127.0.0.1:5173/api/auth/callback` como «Redirect URI».
- `OWNER_SPOTIFY_ID`: tu ID de usuario de Spotify. Tu cuenta debe estar además en los usuarios de la app del panel. Si la cambias, los datos del propietario anterior se borran cuando entra el nuevo.
- `APP_SECRET`: al menos 32 caracteres aleatorios (`openssl rand -base64 48`). Al cambiarlo, todos tienen que volver a entrar.
- `PUBLIC_URL`: `http://127.0.0.1:5173`.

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
3. Aplica las migraciones, construye, publica en Vercel y comprueba `/`, `/api/health` y el inicio de login. Si algo no responde bien, la ejecución falla.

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

El entorno `infra-approval`, que creaban versiones anteriores del asistente, ya no se usa: puedes borrarlo a mano en los ajustes del repositorio («Environments»).

Hasta la primera ejecución del asistente, el workflow falla en el plan porque faltan los secretos, y no publica nada.

Para cambiar una clave (por ejemplo, cuando caduque el token de Vercel): `--olvidar-claves` y vuelve a ejecutar el asistente. Para cambiar un ajuste, edita la variable del entorno `production` en GitHub o vuelve a ejecutar el asistente (en los opcionales, `-` borra el valor). El asistente parte de las variables de GitHub: prevalecen sobre lo guardado en tu equipo.

| En el entorno `production` | Nombres |
| --- | --- |
| Secretos | `NEON_API_KEY`, `VERCEL_API_TOKEN`, `TF_STATE_CONN_STR`, `OWNER_SPOTIFY_ID` |
| Variables | `SPOTIFY_CLIENT_ID`, `PROJECT_NAME`, `VERCEL_TEAM`, `PRODUCTION_DOMAIN`, y si hacen falta `NEON_ORG_ID`, `DATABASE_URL_VERSION`, `APP_SECRET_VERSION`, `REPOSITORY`, `NEON_REGION`, `VERCEL_REGION` |

- El estado de Terraform está en el esquema `setcraft` del proyecto de Neon aparte, con bloqueo. No guarda la contraseña de la base: la cadena de conexión pasa de Neon a Vercel sin escribirse. Si pierdes ese proyecto hay que importar los recursos; conserva el archivo local como copia.
- Si cambias la contraseña en Neon, sube la variable `DATABASE_URL_VERSION` (por defecto 1), lanza `Deploy` y conserva ese valor.
- Terraform genera `APP_SECRET` y lo envía a Vercel sin guardarlo en el estado. Para cambiarlo, sube `APP_SECRET_VERSION` (por defecto 1), lanza `Deploy` y conserva ese valor.
- Quien controle `main` o tu cuenta de GitHub controla Neon y Vercel.
- A mano, en Vercel: acceso de su app de GitHub al repositorio y exclusión del uso de datos para entrenar IA.
