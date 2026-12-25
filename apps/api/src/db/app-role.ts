// The role the API connects with in production: it reads and writes the tables, and
// cannot change them. Run it as the owner, who also runs the migrations.
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const APP_ROLE = 'setcraft_app'

export interface AppRoleOptions {
  /** Direct connection as the owner. */
  ownerUrl: string
  /** Pooled connection to the same database; its user and password are replaced. */
  poolerUrl: string
  password: string
  /** Roles belong to the whole server: the tests use their own. */
  role?: string
}

async function connected(connectionString: string, run: (client: pg.Client) => Promise<void>) {
  // Longer than the pool of the API: the database may be asleep.
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 15_000 })
  // A lost connection also fails the query in course: without a listener it would crash.
  client.on('error', () => {})
  await client.connect()
  try {
    await run(client)
  } finally {
    await client.end()
  }
}

/** Creates the role or updates its password and permissions. Safe to repeat. */
async function grant(client: pg.Client, role: string, password: string) {
  const name = client.escapeIdentifier(role)
  const { rows } = await client.query('select current_database() as database')
  const database = client.escapeIdentifier(rows[0].database)
  const { rowCount } = await client.query('select 1 from pg_roles where rolname = $1', [role])
  // In plain text: the server hashes it, and Neon also checks how strong it is.
  await client.query('begin')
  await client.query(`${rowCount ? 'alter' : 'create'} role ${name} login password ${client.escapeLiteral(password)}`)
  await client.query(`
    revoke create on schema public from public;
    revoke temporary on database ${database} from public;
    grant usage on schema public to ${name};
    grant select, insert, update, delete on all tables in schema public to ${name};
    grant usage on all sequences in schema public to ${name};
    alter default privileges in schema public grant select, insert, update, delete on tables to ${name};
    alter default privileges in schema public grant usage on sequences to ${name};
  `)
  await client.query('commit')
}

/** Logged in as the role: fails unless it can do what the API needs and no more. */
async function check(client: pg.Client) {
  const { rows } = await client.query(`
    select
      exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.member
        where r.rolname = current_user) as member,
      has_database_privilege(current_database(), 'temporary') as temporary`)
  if (rows[0].member) throw new Error('The role is a member of another role.')
  if (rows[0].temporary) throw new Error('The role can create temporary tables.')

  const tables = await client.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public'")
  if (!tables.rowCount) throw new Error('There are no tables to read: apply the migrations first.')
  for (const { tablename } of tables.rows) {
    await client.query(`select 1 from public.${client.escapeIdentifier(tablename)} limit 1`)
  }

  await client.query('begin')
  const refusal = await client.query('create table public.app_role_check (id int)').then(
    () => undefined,
    (error: pg.DatabaseError) => error,
  )
  await client.query('rollback')
  if (!refusal) throw new Error('The role can create tables.')
  // 42501: insufficient_privilege.
  if (refusal.code !== '42501') throw refusal
}

export async function setUpAppRole({ ownerUrl, poolerUrl, password, role = APP_ROLE }: AppRoleOptions) {
  await connected(ownerUrl, (client) => grant(client, role, password))
  const url = new URL(poolerUrl)
  url.username = role
  url.password = password
  await connected(url.href, check)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { DATABASE_URL, DATABASE_POOLER_URL, APP_DATABASE_PASSWORD } = process.env
  try {
    if (!DATABASE_URL || !DATABASE_POOLER_URL || !APP_DATABASE_PASSWORD) {
      throw new Error('DATABASE_URL, DATABASE_POOLER_URL and APP_DATABASE_PASSWORD are required.')
    }
    await setUpAppRole({ ownerUrl: DATABASE_URL, poolerUrl: DATABASE_POOLER_URL, password: APP_DATABASE_PASSWORD })
    console.log('Application role ready.')
  } catch (error) {
    // The logs of the deployment are public, and network errors name the host.
    const { syscall, code, message } = error as NodeJS.ErrnoException
    // With several addresses, the error of the connection has a code and no message.
    console.error('Application role not set up:', syscall || !message ? code : message)
    process.exitCode = 1
  }
}
