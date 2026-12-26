env "local" {
  src = "file://db/schema.sql"
  url = getenv("LOCAL_DATABASE_URL")
  dev = "docker://postgres/17/dev?search_path=public"

  migration {
    dir    = "file://db/migrations?format=golang-migrate"
    format = golang-migrate
  }
}

env "remote" {
  src     = "file://db/schema.sql"
  url     = getenv("DATABASE_URL")
  dev     = "docker://postgres/17/dev?search_path=public"
  schemas = ["public"]

  migration {
    dir              = "file://db/migrations?format=golang-migrate"
    format           = golang-migrate
    revisions_schema = "public"
  }
}
