# The URL of the app is that of the owner with the role setcraft_app, which
# scripts/deploy.sh creates with the same password: SHA-256 of
# "setcraft_app:<password of the owner>". Apart, so that a test can evaluate it.
locals {
  owner = regex("^(?P<scheme>[a-z]+://)[^:/@]+:(?P<password>[^@]+)@(?P<rest>.+)$", local.owner_url)

  app_url = "${local.owner.scheme}setcraft_app:${sha256("setcraft_app:${local.owner.password}")}@${local.owner.rest}"
}
