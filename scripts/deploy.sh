#!/usr/bin/env bash
# What .github/workflows/deploy.yml runs, with the keys and settings in the
# environment: ./scripts/deploy.sh plan|apply|release
# The logs of this repository are public: print no key, connection string or ID
# of the owner.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Its helpers: tf, migrate_database, find_domain, check_site and the messages.
source scripts/setup-wizard.sh

VERCEL_CLI=vercel@69.8.0

# To stderr: it is also called inside $(...).
die() {
  warn "$1" >&2
  exit 1
}

# Without one of these Terraform would undo what it configured.
require() {
  local name missing=""
  for name in "$@"; do
    [[ -n "${!name:-}" ]] || missing+=" $name"
  done
  [[ -z "$missing" ]] \
    || die "Faltan en el entorno «production»:$missing. Ejecuta ./scripts/setup-wizard.sh."
}

# A «Re-run» of an old run would publish old code and apply old infrastructure.
require_tip() {
  local tip
  [[ -n "${GITHUB_SHA:-}" ]] || return 0
  tip=$(git ls-remote origin refs/heads/main) || die "No he podido consultar la punta de main."
  [[ "${tip%%[[:space:]]*}" == "$GITHUB_SHA" ]] \
    || die "Este commit ya no es la punta de main: no toco producción. Lanza «Deploy» sobre main."
}

terraform_init() {
  tf init -input=false -lockfile=readonly || die "Ha fallado «terraform init»."
}

require_terraform_settings() {
  require TF_VAR_owner_spotify_id TF_VAR_spotify_client_id TF_VAR_project_name \
    TF_VAR_vercel_team TF_VAR_production_domain
}

# Tells the workflow whether there is anything to approve.
plan_changes() {
  local status=0 changes=false
  require_terraform_settings
  terraform_init
  tf plan -input=false -detailed-exitcode || status=$?
  case "$status" in
    0) ;;
    2) changes=true ;;
    *) die "Ha fallado «terraform plan»." ;;
  esac
  echo "changes=$changes" >> "$GITHUB_OUTPUT"
}

apply_changes() {
  require_terraform_settings
  terraform_init
  tf apply -input=false -auto-approve || die "Ha fallado «terraform apply»."
}

# A state without outputs gives an empty value and no error.
output() {
  local value
  value=$(tf output -raw "$1") && [[ -n "$value" ]] || die "El estado de Terraform no tiene «$1»."
  printf '%s' "$value"
}

# check_login DOMAIN: the start of the login leads to Spotify and back to DOMAIN.
# It fails if the app has no login configured or another PUBLIC_URL.
check_login() {
  local answer url
  answer=$(curl -sS --max-time 30 -X POST -H "Origin: https://$1" "https://$1/api/auth/login") || answer=""
  url=$(printf '%s' "$answer" | jq -r '.url // empty' 2>/dev/null) || url=""
  if [[ "$url" != "https://accounts.spotify.com/authorize?"* \
    || "$url" != *"redirect_uri=https%3A%2F%2F$1%2Fapi%2Fauth%2Fcallback"* ]]; then
    warn "El inicio de login no lleva a Spotify con la vuelta a https://$1."
    return 1
  fi
  say "El inicio de login lleva a Spotify."
}

# Migrations first: if they fail, nothing is published.
release() {
  local project database user team expected
  terraform_init
  project=$(output neon_project_id)
  database=$(output neon_database_name)
  user=$(output neon_database_user)
  PROJECT_ID=$(output vercel_project_id)
  team=$(output vercel_team_id)
  expected=$(output production_domain)
  migrate_database "$project" "$database" "$user" || die "No se han aplicado las migraciones."
  pnpm build || die "Ha fallado «pnpm build»."
  VERCEL_TOKEN="$VERCEL_API_TOKEN" VERCEL_ORG_ID="$team" VERCEL_PROJECT_ID="$PROJECT_ID" \
    npx --yes "$VERCEL_CLI" deploy --prebuilt --prod --yes || die "No se ha publicado el despliegue."
  team_query "$team"
  find_domain "$expected" || die "No he podido consultar los dominios del proyecto en Vercel."
  [[ "$DOMAIN" == "$expected" ]] \
    || die "La dirección de producción es $DOMAIN, no $expected: ponla con ./scripts/setup-wizard.sh."
  check_site "$DOMAIN" || die "La web publicada no responde como debe."
  check_login "$DOMAIN" || die "El login publicado no responde como debe."
}

# The keys reach only the command that needs each one, not pnpm, npx or curl.
export -n NEON_API_KEY VERCEL_API_TOKEN PG_CONN_STR TF_VAR_owner_spotify_id
# The workflow sets every setting; an unset one is empty, which Terraform would take as its value.
for name in $(compgen -e TF_VAR_); do
  [[ -n "${!name}" ]] || unset "$name"
done
require NEON_API_KEY VERCEL_API_TOKEN PG_CONN_STR
mask_connection "$PG_CONN_STR"
require_tip

case "${1:-}" in
  plan) plan_changes ;;
  apply) apply_changes ;;
  release) release ;;
  *) die "Uso: ./scripts/deploy.sh plan|apply|release" ;;
esac
