output "production_domain" {
  description = "Expected address of production. A taken vercel.app name gets another one."
  value       = coalesce(var.production_domain, "${var.project_name}.vercel.app")
}

# The database URL is not an output: it is never written to the state, and only
# goes from the database module to the hosting module.
