# Try a NestJS trash bin on one model

Use this check to decide whether the default Prisma filters, actor tracking,
administrator restore and retention cutoff fit your app. It installs the
published `@nestarc/soft-delete@0.7.6` with NestJS 11.2.12 and Prisma 7.10.1.
The package checkout and its build output are unnecessary for the default run.

This example pins Prisma 7.10.1's transitive `mysql2` and `effect` versions in
its own `package.json` and lockfile. Review these overrides when upgrading
Prisma. They do not change the dependencies of apps that install soft-delete.

## Run

Use Node.js 24 (tested on 24.23.0), npm 11 and a disposable PostgreSQL database on `127.0.0.1` or
`localhost`. The database role needs permission to create schemas. Set
`DATABASE_URL` to a local PostgreSQL URL with a database name and no query
parameters. Use a test account and keep its credentials out of source control.

```sh
cd examples/trash-bin
node --version
npm ci --strict-peer-deps
npm ls @nestarc/soft-delete @nestjs/core @prisma/client
npm test
```

The test generates a client, compiles TypeScript and starts a loopback HTTP
server on a free port. It creates a randomly named schema, then closes the
server and drops the schema during teardown. A successful run exits with
code 0 and prints three checks.

| Check | Evidence |
| --- | --- |
| Delete | Anonymous delete returns 401. After an admin deletes the article, normal reads hide it and the stored row records `deletedBy = editor`. |
| Trash and restore | Members receive 403 on both routes. An admin sees the row and restores it. It reappears in ordinary reads with `deletedBy` cleared. |
| Purge | Of three seeded states, only the row deleted strictly before the 30-day cutoff is removed. The active row and the row exactly at the cutoff survive. |

## Apply it to your app

1. Add the two nullable fields from [schema.prisma](schema.prisma) in a reviewed migration. Use the same extended client in controllers and `SoftDeleteService`. The raw client in [check.ts](check.ts) is for fixture setup and physical row checks.
2. Replace the in-memory test sessions in [app.ts](app.ts) with verified identities before the package middleware runs. A guard that first sets `req.user` runs too late for `actorExtractor`. Keep the admin guards because `@OnlyDeleted()` changes query filtering only.
3. Review retention rules and foreign keys before scheduling irreversible purge. This check calls it once. Test nested reads and cascade restore separately if your app needs them.

## Compare a local candidate

After the default run, point `SOFT_DELETE_TARBALL` to the absolute path of the
archive produced by `npm pack` in the package repository. Check the installed
version before testing. The manifest still pins 0.7.6, so `npm ls` may flag
the temporary version until the final clean install restores that pin.

```sh
npm install --strict-peer-deps --no-save --ignore-scripts "${SOFT_DELETE_TARBALL:?Set the candidate tarball path}"
node -p "require('./node_modules/@nestarc/soft-delete/package.json').version"
npm test
npm ci --strict-peer-deps
```
