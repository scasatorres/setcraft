# Each provider lives in its own module: swapping one means rewriting that module
# with the same variables and outputs.
module "database" {
  source = "./modules/database"

  name      = var.project_name
  region_id = var.neon_region
  org_id    = var.neon_org_id
}

# Encrypts the login cookie and the Spotify tokens. A new value on every run, but
# Vercel only receives it when its version changes: it never reaches the state.
ephemeral "random_password" "app_secret" {
  length  = 64
  special = false
}

# What Vercel shows to run the daily task. Like the one above, it never reaches the state.
ephemeral "random_password" "cron_secret" {
  length  = 48
  special = false
}

module "hosting" {
  source = "./modules/hosting"

  name              = var.project_name
  github_repository = var.github_repository
  function_region   = var.vercel_region
  spotify_client_id = var.spotify_client_id

  database_url         = module.database.database_url
  database_url_version = var.database_url_version

  owner_spotify_id   = var.owner_spotify_id
  app_secret         = ephemeral.random_password.app_secret.result
  app_secret_version = var.app_secret_version
  cron_secret        = ephemeral.random_password.cron_secret.result
  # Only once the real address is known: a taken vercel.app name gets another one.
  public_url = var.production_domain == null ? "" : "https://${var.production_domain}"
}
