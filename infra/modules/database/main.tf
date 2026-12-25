# Plain PostgreSQL on Neon's free plan.
terraform {
  required_providers {
    neon = {
      source = "neondatabase/neon"
    }
  }
}

variable "name" {
  type = string
}

variable "region_id" {
  type = string
}

variable "org_id" {
  type    = string
  default = null
}

resource "neon_project" "this" {
  name          = var.name
  region_id     = var.region_id
  org_id        = var.org_id
  pg_version    = 17
  database_name = "setcraft"
  database_user = "setcraft"

  # The free plan keeps 6 hours of point-in-time restore.
  history_retention_seconds = 21600

  # The smallest size, without autoscaling: the free plan counts size by time awake.
  primary_compute = {
    autoscaling_limit_min_cu = 0.25
    autoscaling_limit_max_cu = 0.25
  }

  # Replacing the project would delete the database: stop the plan instead.
  lifecycle {
    prevent_destroy = true
  }
}

# Read on each run and never stored: it holds the password.
ephemeral "neon_connection_uri" "this" {
  project_id  = neon_project.this.id
  branch_id   = neon_project.this.branch.id
  endpoint_id = neon_project.this.primary_compute.id
  database    = neon_project.this.database_name
  role        = neon_project.this.database_user
}

locals {
  owner_url = ephemeral.neon_connection_uri.this.uri_pooler
}

output "database_url" {
  description = "Pooled connection, as serverless functions need, with the role of the app."
  value       = local.app_url
  sensitive   = true
  ephemeral   = true
}

output "project_id" {
  value = neon_project.this.id
}

output "database_name" {
  value = neon_project.this.database_name
}

output "database_user" {
  value = neon_project.this.database_user
}
