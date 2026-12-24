# Each provider lives in its own module: swapping one means rewriting that module
# with the same variables and outputs.
module "database" {
  source = "./modules/database"

  name      = var.project_name
  region_id = var.neon_region
  org_id    = var.neon_org_id
}

module "hosting" {
  source = "./modules/hosting"

  name              = var.project_name
  github_repository = var.github_repository
  function_region   = var.vercel_region
  spotify_client_id = var.spotify_client_id

  database_url         = module.database.database_url
  database_url_version = var.database_url_version
}
