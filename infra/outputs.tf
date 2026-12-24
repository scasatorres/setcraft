output "production_domain" {
  description = "Expected address of production. A taken vercel.app name gets another one."
  value       = coalesce(var.production_domain, "${var.project_name}.vercel.app")
}

# The database URL is not an output: it is never written to the state, and only
# goes from the database module to the hosting module.

# scripts/deploy.sh reads these to migrate and publish.
output "neon_project_id" {
  value = module.database.project_id
}

output "neon_database_name" {
  value = module.database.database_name
}

output "neon_database_user" {
  value = module.database.database_user
}

output "vercel_project_id" {
  value = module.hosting.project_id
}

output "vercel_team_id" {
  value = module.hosting.team_id
}
