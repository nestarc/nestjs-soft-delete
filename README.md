# @nestarc/soft-delete

[![npm version](https://img.shields.io/npm/v/@nestarc/soft-delete.svg)](https://www.npmjs.com/package/@nestarc/soft-delete)
[![npm downloads](https://img.shields.io/npm/dm/@nestarc/soft-delete.svg)](https://www.npmjs.com/package/@nestarc/soft-delete)
[![CI](https://github.com/nestarc/nestjs-soft-delete/actions/workflows/ci.yml/badge.svg)](https://github.com/nestarc/nestjs-soft-delete/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Docs](https://img.shields.io/badge/docs-nestarc.dev-blue.svg)](https://nestarc.dev/packages/soft-delete/)

Build a **trash bin for NestJS and Prisma**. Use the extended client to hide
deleted rows from normal reads, let authorized admins restore them and purge
expired rows on a schedule you control.

[Try the trash bin](./examples/trash-bin/README.md) · [Adoption guide](https://nestarc.dev/packages/soft-delete/agent-guide) · [한국어 가이드](https://nestarc.dev/ko/packages/soft-delete/agent-guide) · [Install](#installation) · [Compatibility](#compatibility)

## Should you use this package?

| Requirement | Decision |
| --- | --- |
| Several models need consistent trash, restore, actor tracking or retention | Pilot one model on NestJS 10/11 and Prisma 5/6/7. The example uses NestJS 11 and Prisma 7. |
| One table already has reliable `deletedAt` filters and restore logic | Keep the existing repository if it passes the same checks. |
| A restore must never revive a child deleted independently | Keep cascade restore disabled. Its **±1 second** window can include an earlier deletion. Track a deletion operation ID in your own transaction for exact membership. |
| NestJS 12, automatic filtering of to-one relations, or nested write interception | These requirements are outside the current contract. |

**Before adopting**, verify that normal reads hide a deleted row, an ordinary
user gets HTTP 403 on admin routes, and an authorized restore brings back the
row. The app owns authorization. `@OnlyDeleted()` and `@WithDeleted()` select
rows. Raw Prisma delegates can still permanently delete them.

For nested lists, enable [relation filters](#relation-filters) and provide
full DMMF. For `deletedBy`, authenticate before the actor middleware runs.
If a guard first sets `req.user`, the middleware has already read it.

---

## Why @nestarc/soft-delete?

Many Prisma soft-delete libraries are framework-agnostic — they work, but they leave NestJS users to wire up request-scoped filter context, route decorators, and event handling by hand. `@nestarc/soft-delete` is designed for NestJS first:

- **NestJS-native** — `forRoot()` / `forRootAsync()`, DI tokens, interceptors, middleware, and `@nestjs/event-emitter` integration out of the box
- **Async-safe filter context** — `AsyncLocalStorage`-backed filter modes per request, automatically wired by route decorators
- **Explicit DMMF injection** — provide full relation metadata for cascade and relation filtering across generated-client layouts
- **Safety guardrails** — `maxCascadeDepth` guard, timestamp-matched cascade restore, typed errors, dual ESM/CJS

### Comparison with alternatives

| Feature | `@nestarc/soft-delete` | `prisma-extension-soft-delete` | `prisma-soft-delete-middleware` |
|---|:-:|:-:|:-:|
| NestJS module (`forRoot` / `forRootAsync`) | ✅ | ❌ | ❌ |
| Route decorators (`@WithDeleted` / `@OnlyDeleted` / `@SkipSoftDelete`) | ✅ | ❌ | ❌ |
| `AsyncLocalStorage` request context | ✅ | ❌ | ❌ |
| Lifecycle events (deleted / restored / purged) | ✅ | ❌ | ❌ |
| `purge()` API for retention policies | ✅ | ❌ | ❌ |
| `restoreMany()` bulk restore API | ✅ | ❌ | ❌ |
| Opt-in to-many relation read filters | ✅ | see project docs | see project docs |
| Cascade soft-delete | ✅ | ✅ | ✅ |
| Cascade restore (timestamp-matched) | ✅ | see project docs | see project docs |
| Actor tracking (`deletedBy`) | ✅ | ✅ | ✅ |
| Explicit cascade DMMF override | ✅ | see project docs | see project docs |
| Testing utilities | ✅ | ❌ | ❌ |
| ESM + CJS dual build | ✅ | ✅ | ✅ |

If you do not use NestJS, `prisma-extension-soft-delete` is a great choice. If you do, this library saves you from building the integration layer yourself.

---

## Table of Contents

- [Why @nestarc/soft-delete?](#why-nestarcsoft-delete)
- [Features](#features)
- [Installation](#installation)
- [Compatibility](#compatibility)
- [Quick Start](#quick-start)
- [How It Works](#how-it-works)
- [Configuration](#configuration)
- [Decorators](#decorators)
- [Relation Filters](#relation-filters)
- [Cascade Configuration](#cascade-configuration)
- [Events](#events)
- [Restore and Bulk Restore](#restore-and-bulk-restore)
- [Purge (Scheduled Hard-Delete)](#purge-scheduled-hard-delete)
- [Testing](#testing)
- [Unique Constraint Strategy](#unique-constraint-strategy)
- [Standalone Usage](#standalone-usage)
- [Performance](#performance)
- [FAQ / Troubleshooting](#faq--troubleshooting)
- [API Reference](#api-reference)
- [License](#license)

---

## Features

- 🪶 **Prisma extension rewrite** — `delete` and `deleteMany` automatically become `update` / `updateMany` setting `deletedAt`
- 🔍 **Transparent query filtering** — `findMany`, `findFirst`, `findUnique`, `count`, `aggregate`, `groupBy` exclude soft-deleted rows by default
- 🧭 **Opt-in relation filters** — to-many `include` / `select` trees can exclude soft-deleted children by default
- 🌊 **Cascade soft-delete & restore** — across related models, with timestamp-matched restore semantics
- ↩️ **Restore and deletion strategies** — `restore()`, `restoreMany()`, `forceDelete()`, and `purge()` on `SoftDeleteService`
- 🎯 **Route-level filter control** — `@WithDeleted()`, `@OnlyDeleted()`, `@SkipSoftDelete()`, `@WithDeletedRelations()` decorators
- 👤 **Actor tracking** — automatic `deletedBy` via `actorExtractor`
- 📡 **Lifecycle events** — `SoftDeletedEvent`, `RestoredEvent`, `PurgedEvent` via `@nestjs/event-emitter`
- 🧪 **Testing utilities** — `TestSoftDeleteModule`, `expectSoftDeleted`, `expectNotSoftDeleted`, `expectCascadeSoftDeleted`
- ⚡ **Explicit DMMF injection** — provide full relation metadata when cascade or relation filtering is enabled
- 🔌 **Standalone usable** — `createPrismaSoftDeleteExtension()` works without NestJS
- 🌐 **Global module** — register once, use everywhere

---

## How It Works

A request flows through NestJS → middleware → interceptor → controller → the Prisma extension. The extension intercepts both write and read operations using the request-scoped `SoftDeleteContext` to decide what to do:

```mermaid
flowchart LR
    Req([HTTP Request]) --> MW["Actor Middleware<br/>extracts actorId"]
    MW --> IC["Filter Interceptor<br/>reads @WithDeleted /<br/>@OnlyDeleted /<br/>@SkipSoftDelete"]
    IC -. sets .-> Ctx[("SoftDeleteContext<br/>AsyncLocalStorage")]
    IC --> Ctl["Controller / Service"]
    Ctl -->|"prisma.client.user.delete()"| Ext["Prisma $extends<br/>query interceptor"]
    Ext -. reads .-> Ctx
    Ext --> Branch{operation}
    Branch -->|"delete / deleteMany"| Soft["UPDATE deletedAt + deletedBy<br/>Cascade via DMMF<br/>Emit SoftDeletedEvent"]
    Branch -->|"find* / count / aggregate"| Filter["inject WHERE deletedAt IS NULL<br/>unless @WithDeleted / @OnlyDeleted"]
    Soft --> DB[(Database)]
    Filter --> DB
```

- **`SoftDeleteActorMiddleware`** extracts the actor ID from the incoming request via `actorExtractor`.
- **`SoftDeleteFilterInterceptor`** reads route metadata (`@WithDeleted`, `@OnlyDeleted`, `@SkipSoftDelete`) and stores the filter mode in `SoftDeleteContext` (an `AsyncLocalStorage` store) for the rest of the async chain.
- **The Prisma extension** consults `SoftDeleteContext` on every operation: write operations are rewritten to `UPDATE`s setting `deletedAt` (and optionally `deletedBy`), and read operations get a `deletedAt` filter injected.
- **Cascade** walks the configured parent → children graph using Prisma DMMF metadata, with `maxCascadeDepth` as a safety bound.
- **Events** fire after each soft-delete / restore / purge for notifications, cache invalidation, or replication. They are not authoritative audit evidence.

---

## Installation

### Existing NestJS app

Check the installed versions first. Keep the app's NestJS and Prisma majors.
This example uses the published 0.7.6 baseline. For Tenancy 0.18.0 or Audit
Log 0.9.1, check [Compatibility](#compatibility) before installing.

```bash
node --version
npm ls @nestjs/common @nestjs/core @prisma/client prisma
npm view @nestarc/soft-delete@0.7.6 version peerDependencies
npm install --save-exact --strict-peer-deps @nestarc/soft-delete@0.7.6
npm ls @nestarc/soft-delete @nestjs/common @nestjs/core @prisma/client
```

### Empty PostgreSQL trial

Start in a new project with Node 24.23.0. This reproducible baseline pins the
published 0.7.6 package. Installing unversioned NestJS dependencies afterwards
can upgrade the project to NestJS 12 and invalidate its peer dependencies.

```bash
npm install --strict-peer-deps --save-exact @nestarc/soft-delete@0.7.6 \
  @nestjs/common@11.2.12 @nestjs/core@11.2.12 @nestjs/platform-express@11.2.12 \
  @prisma/client@7.10.1 @prisma/adapter-pg@7.10.1 pg@8.23.1 \
  reflect-metadata@0.2.2 rxjs@7.8.2
npm install --save-dev --save-exact --strict-peer-deps prisma@7.10.1 dotenv@16.6.1 \
  typescript@5.9.3 @types/node@24.19.5 @types/pg@8.20.3
npm ls @nestarc/soft-delete @nestjs/common @nestjs/core @prisma/client prisma
```

The [runnable NestJS example](./examples/trash-bin/README.md) includes a lockfile
and a PostgreSQL smoke test. You can also [download the standalone example](https://nestarc.dev/packages/soft-delete/agent-guide#try-it).
For an existing app, match the driver adapter to the Prisma client.

### Optional integrations for the NestJS 11 baseline

```bash
# For lifecycle events
npm install --strict-peer-deps @nestjs/event-emitter@3

# For atomic audit lifecycle evidence (Node ^22.23.4 || ^24.22.1)
npm install --strict-peer-deps --save-exact @nestarc/audit-log@0.8.0

# Optional tenant context and transaction composition
npm install --strict-peer-deps --save-exact @nestarc/tenancy@0.16.4

# For scheduled purge jobs
npm install --strict-peer-deps @nestjs/schedule@5
```

---

## Compatibility

The published peer dependency range supports NestJS 10/11 and Prisma 5/6/7.
Prisma 7 is the primary development and PostgreSQL E2E target. Prisma 5/6 remain
covered for the shared extension package boundary:

| Node.js | NestJS | Prisma | Scope |
|---|---|---|---|
| 20 | 10 | 5 | lint, unit tests, build |
| 22 | 11 | 6 | lint, unit tests, build |
| 24 | 11 | 7 | lint, unit tests, build, PostgreSQL E2E |

Soft-delete's Node.js range remains `^20.19.0 || ^22.12.0 || >=24.0.0`.
Cascade and relation filters require explicit DMMF metadata on every supported
Prisma version.

### Optional Tenancy and Audit Log integrations

Soft-delete **0.7.7** adds `@nestarc/tenancy ^0.18.0` and
`@nestarc/audit-log ^0.9.1` to the existing optional peer ranges. Both packages
remain optional. Tenancy 0.17.x and Audit Log 0.9.0 are outside these ranges.
The current combination requires Node.js `^22.23.4 || ^24.22.1`, NestJS 10/11
and Prisma 6/7. Check the individual engine ranges when using older versions.

The 0.7.6 release excludes Tenancy 0.18.0 and Audit Log 0.9.1. For **0.7.7**,
check the registry before installing. If it is still a release candidate,
follow the [local tarball instructions](./examples/trash-bin/README.md).
Use the following combination only after npm lists 0.7.7:

```bash
npm view @nestarc/soft-delete@0.7.7 version && \
  npm install --save-exact --strict-peer-deps @nestarc/soft-delete@0.7.7 @nestarc/audit-log@0.9.1 @nestarc/tenancy@0.18.0
```

For a staged upgrade from 0.7.6, upgrade soft-delete first. Keep Tenancy 0.16.4
and Audit Log 0.8.0 while moving audit-owned transactions to the
[explicit callback](#atomic-audit-log-integration). Before upgrading Tenancy,
remove `interactiveTransactionSupport` and review the
[Tenancy transaction migration](https://nestarc.dev/packages/tenancy/migration#upgrade-to-0-17-0).
Then upgrade Tenancy to 0.18.0 and Audit Log to 0.9.1, checking isolation and
rollback after each step. Soft-delete requires no schema migration for this update.

The [composition runner](#project-validation) checks all four combinations of
Tenancy 0.16.4/0.18.0 and Audit Log 0.8.0/0.9.1 against PostgreSQL with NestJS
11.2.1, Node.js 22.23.4/24.22.1 and Prisma 6.19.3/7.10.1. The development
baseline stays on Audit Log 0.4.1 and Tenancy 0.15.0.

---

## Quick Start

### 1. Prisma schema

Use Prisma 7's generated-client output and add `deletedAt` (and optionally
`deletedBy`) to every model you want to soft-delete:

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}

model User {
  id        Int      @id @default(autoincrement())
  email     String   @unique
  name      String
  deletedAt DateTime?
  deletedBy String?
}
```

Configure the CLI datasource at the project root:

```typescript
// prisma.config.ts
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: env('DATABASE_URL'),
  },
});
```

If a soft-deleted model has values that must be unique among active rows, add an
active-row unique index in your database migration. A plain `@unique` still
counts soft-deleted rows. See [Unique Constraint Strategy](#unique-constraint-strategy).

Set `DATABASE_URL` to an isolated development database. Review the generated
migration before applying it and regenerate the client.

```bash
npx prisma migrate dev --create-only --name add_soft_delete
# Review the generated SQL before continuing.
npx prisma migrate dev
npx prisma generate
```

### 2. Set up PrismaService

Apply the soft-delete extension in your `PrismaService`. This intercepts `delete()`
calls and injects query filters. The query-only extension preserves the generated
model API; the factory narrows its schema-independent package type so that
`client.user` retains the generated types:

```typescript
// prisma.service.ts
import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { createPrismaSoftDeleteExtension } from '@nestarc/soft-delete';

function createSoftDeleteClient(base: PrismaClient) {
  return base.$extends(createPrismaSoftDeleteExtension({
    softDeleteModels: ['User'],
    deletedAtField: 'deletedAt',
    deletedByField: 'deletedBy',
  })) as unknown as Omit<PrismaClient, '$on' | '$use'>;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  readonly client: ReturnType<typeof createSoftDeleteClient>;

  constructor() {
    super({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    this.client = createSoftDeleteClient(this);
  }

  async onModuleInit() {
    await this.$connect();
  }
}
```

> **Important:** Use `prisma.client.user.delete()` (the extended client) for soft-delete behavior.
> Direct `prisma.user.delete()` calls bypass the extension and perform hard deletes.

### 3. Register the module

Export the Prisma service and its extended client from a global module. This makes
the client token visible inside `SoftDeleteModule`; a provider declared only in
`AppModule.providers` is not visible to that imported module.

```typescript
// prisma.module.ts
import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

export const EXTENDED_PRISMA = Symbol('EXTENDED_PRISMA');

@Global()
@Module({
  providers: [
    PrismaService,
    {
      provide: EXTENDED_PRISMA,
      useFactory: (prisma: PrismaService) => prisma.client,
      inject: [PrismaService],
    },
  ],
  exports: [PrismaService, EXTENDED_PRISMA],
})
export class PrismaModule {}
```

Import it before configuring soft-delete and register the controller from the next
step. Both controller queries and restore operations then use the same extended
client:

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { SoftDeleteModule } from '@nestarc/soft-delete';
import { EXTENDED_PRISMA, PrismaModule } from './prisma.module';
import { UsersController } from './users.controller';

@Module({
  imports: [
    PrismaModule,
    SoftDeleteModule.forRoot({
      softDeleteModels: ['User'],
      deletedAtField: 'deletedAt',
      deletedByField: 'deletedBy',
      actorExtractor: (req) => req.user?.id ?? null,
      prismaServiceToken: EXTENDED_PRISMA,
    }),
  ],
  controllers: [UsersController],
})
export class AppModule {}
```

`SoftDeleteModule` is global — you do not need to import it in feature modules.

### 4. Use in a controller

The example assumes your authentication middleware sets `req.user` before
`SoftDeleteActorMiddleware`. Supply your application's `AdminGuard` to
authorize access to deleted records. The [trash bin example](./examples/trash-bin/README.md)
shows how to test this with two simulated identities.

```typescript
// users.controller.ts
import { Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { SoftDeleteService, WithDeleted } from '@nestarc/soft-delete';
import { AdminGuard } from './admin.guard';
import { PrismaService } from './prisma.service';

@Controller('users')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly softDelete: SoftDeleteService,
  ) {}

  // Soft-deletes the user (sets deletedAt) via the extended client
  @Delete(':id')
  @UseGuards(AdminGuard)
  remove(@Param('id') id: string) {
    return this.prisma.client.user.delete({ where: { id: +id } });
  }

  // Normal findMany — deleted users are automatically excluded
  @Get()
  findAll() {
    return this.prisma.client.user.findMany();
  }

  // Include soft-deleted users in results
  @Get('all')
  @UseGuards(AdminGuard)
  @WithDeleted()
  findAllIncludingDeleted() {
    return this.prisma.client.user.findMany();
  }

  // Restore a soft-deleted user
  @Post(':id/restore')
  @UseGuards(AdminGuard)
  restore(@Param('id') id: string) {
    return this.softDelete.restore('User', { id: +id });
  }
}
```

---

## Atomic audit-log integration

For authoritative lifecycle evidence, configure `auditLifecycle: 'atomic-required'`
on the soft-delete extension and module, and apply audit-log before soft-delete.
The lifecycle client must execute its writes inside `withAuditTransaction()`.

For **audit-log 0.9.1 + tenancy 0.18.0**, derive a dedicated lifecycle client from
the base Prisma client with `audit → soft-delete`. Pass
`tenancyTransactionCallback(tenancyService, work)` to `withAuditTransaction()` so
the authorized tenant is bound to the same database connection before work begins.
Keep the per-query tenancy extension on a separate client for ordinary queries;
do not apply it to this lifecycle client.

The following factory uses the `User`, `Post`, and `Comment` tables from your
schema, with explicit DMMF for cascade and mapped table names for audit row locks.
Pass the generated Prisma namespace from that same client through `prismaModule`.
Use [the DMMF setup below](#dmmf-metadata-with-prisma-7) to obtain `dmmf`.

```typescript
// lifecycle-client.ts
import { Prisma, PrismaClient } from './generated/prisma/client';
import {
  TenancyService, tenancyTransactionCallback,
} from '@nestarc/tenancy';
import {
  createAuditExtension, type AuditTransactionMethods,
} from '@nestarc/audit-log';
import {
  createPrismaSoftDeleteExtension, type PrismaDmmfLike,
} from '@nestarc/soft-delete';

export function createLifecycleClient(
  base: PrismaClient,
  tenancyService: TenancyService,
  dmmf: PrismaDmmfLike,
) {
  const models = ['User', 'Post', 'Comment'];
  const batchCap = 1000;
  const softDeleteOptions = {
    softDeleteModels: models,
    auditLifecycle: 'atomic-required' as const,
    auditMaxBatchRecords: batchCap,
    cascade: { User: ['Post'], Post: ['Comment'] },
    dmmf,
  };
  const client = base
    .$extends(createAuditExtension({
      consistency: 'atomic-required',
      trackedModels: models,
      tenantRequired: true,
      tenantResolver: () => tenancyService.getCurrentTenantOrThrow(),
      maxBatchRecords: batchCap,
      databaseMapping: {
        User: { tableName: 'users' },
        Post: { tableName: 'posts' },
        Comment: { tableName: 'comments' },
      },
      prismaModule: { Prisma },
    }))
    .$extends(createPrismaSoftDeleteExtension(softDeleteOptions));

  // The second extension preserves this capability at runtime. Narrow the
  // published type to the method used by this wrapper.
  const owner = client as unknown as Pick<
    AuditTransactionMethods<Prisma.TransactionClient>, 'withAuditTransaction'
  >;
  function transact<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return owner.withAuditTransaction(
      tenancyTransactionCallback(tenancyService, work),
    );
  }
  return { client, softDeleteOptions, transact };
}
```

Create the factory result once in your `PrismaService` using its base client,
injected `TenancyService`, and DMMF. Export `lifecycle.client` through a provider
token such as `LIFECYCLE_PRISMA`, then give that token and the same options to
`SoftDeleteModule`. The provider must be exported by an imported global module,
or by a module listed in `SoftDeleteModule.forRootAsync({ imports: [...] })`;
a provider in the parent application's `providers` alone is not visible there.

```typescript
// Inside an authorized tenant context; lifecycle is the factory result above.
await lifecycle.transact((tx) =>
  tx.user.delete({ where: { id: userId } }),
);

// softDeleteService must use lifecycle.client and lifecycle.softDeleteOptions.
await lifecycle.transact(() =>
  softDeleteService.restore('User', { id: userId }),
);
```

For Nest registration, use
`SoftDeleteModule.forRoot({ ...lifecycle.softDeleteOptions, prismaServiceToken: LIFECYCLE_PRISMA })`.
This also creates the configured cascade handler for restore operations. See the
[complete NestJS provider example](https://nestarc.dev/guide/prisma-extension-chaining#register-the-lifecycle-client-with-nest)
for the same wiring pattern. Use the [version pins above](#optional-tenancy-and-audit-log-integrations)
when following an example written for an older combination.

Resolve and authorize the tenant before calling `transact`. HTTP applications can
use the context established by `TenancyModule`; background workers must enter an
authorized tenant with `TenancyContext.run(tenantId, work)`. Configure audit-log's
actor middleware or `AuditContext.runAs()` separately; a tenant context does not
identify an actor. PostgreSQL RLS policies and a non-bypass application role must
already be configured on the tenant tables. The callback sets the tenant value;
it does not create policies or add tenant fields to writes. Keep the same tenant
for the entire transaction, use the supplied `tx` for business queries, and write
tenant fields explicitly on inserts.

The bridge retains the atomic capability handshake introduced in audit-log 0.4.1.
Older baseline compositions remain covered, but tenancy versions without
`tenancyTransactionCallback()` cannot use the new example. Best-effort audit
clients and calls outside `withAuditTransaction()` fail closed. Audit actions are
`Model.softDeleted`, `Model.restored`, and `Model.purged`. Cascade and supported
bulk operations write one record-level row per affected record; lifecycle events
remain notification-only.

Every soft-delete model, including cascade children, must also be present in
audit-log's `trackedModels` and `databaseMapping`. Restore, restoreMany, forceDelete,
and purge must use the same fully composed lifecycle client as the transaction
owner. Provide DMMF for custom-PK audited bulk operations; configure audit-log's
`primaryKey` map and, for mapped tables or columns, `databaseMapping.tableName`
and `primaryKeyColumn` as well. `auditMaxBatchRecords` caps soft-delete bulk
conversion; audit-log's `maxBatchRecords` independently caps physical purge, so
keep the limits aligned. Let failures propagate out of the transaction callback.

---

## Configuration

All options for `SoftDeleteModule.forRoot()`:

| Option | Type | Default | Description |
|---|---|---|---|
| `softDeleteModels` | `string[]` | — | **Required.** Model names to enable soft-delete for. |
| `deletedAtField` | `string` | `'deletedAt'` | Prisma field that stores the soft-delete timestamp. |
| `deletedByField` | `string \| null` | `null` | Prisma field to store the actor ID who deleted the record. |
| `actorExtractor` | `(req: any) => string \| null` | `undefined` | Function to extract the actor ID from the incoming request. |
| `cascade` | `Record<string, string[]>` | `undefined` | Parent-to-children cascade map (see Cascade section). |
| `maxCascadeDepth` | `number` | `3` | Maximum depth for recursive cascade operations. |
| `dmmf` | `PrismaDmmfLike` | `undefined` | Explicit Prisma DMMF metadata. Required for cascade, relation filters, and custom-PK audited bulk operations. |
| `relationFilters` | `boolean \| { enabled?: boolean; maxDepth?: number }` | `false` | Opt in to active-only filtering for to-many relation `include` / `select` trees. Requires DMMF metadata. |
| `auditLifecycle` | `'atomic-required'` | `undefined` | Require the `@nestarc/audit-log` same-transaction lifecycle bridge. |
| `auditMaxBatchRecords` | `number` | `1000` | Maximum rows converted to record-level `deleteMany`/`restoreMany` audit mutations. |
| `prismaServiceToken` | `any` | — | **Required.** DI token of your `PrismaService`. |
| `enableEvents` | `boolean` | `false` | Emit lifecycle events. Requires `@nestjs/event-emitter`. |

### Async registration

Import the `PrismaModule` from Quick Start alongside your configuration module.
Its exported `EXTENDED_PRISMA` token supplies the same extended client to the
async registration:

```typescript
SoftDeleteModule.forRootAsync({
  imports: [ConfigModule, PrismaModule],
  prismaServiceToken: EXTENDED_PRISMA,
  useFactory: (config: ConfigService) => ({
    softDeleteModels: config.get('SOFT_DELETE_MODELS').split(','),
    deletedAtField: 'deletedAt',
    prismaServiceToken: EXTENDED_PRISMA,
  }),
  inject: [ConfigService],
});
```

---

## Decorators

Apply to controller route handlers to change the filter mode for that request.

### `@WithDeleted()`

Include soft-deleted records alongside active ones.

```typescript
@Get('trash-and-active')
@WithDeleted()
findAll() {
  return this.prisma.client.post.findMany();
}
```

### `@OnlyDeleted()`

Return only soft-deleted records.

```typescript
@Get('trash')
@OnlyDeleted()
findTrashed() {
  return this.prisma.client.post.findMany();
}
```

### `@SkipSoftDelete()`

Bypass soft-delete logic entirely — `delete` performs a real hard-delete.

```typescript
@Delete(':id/hard')
@SkipSoftDelete()
hardDelete(@Param('id') id: string) {
  return this.prisma.client.post.delete({ where: { id: +id } });
}
```

### `@WithDeletedRelations(...paths)`

When `relationFilters` is enabled, include deleted rows for selected to-many
relation paths while keeping normal root filtering.

```typescript
@Get(':id')
@WithDeletedRelations('posts', 'posts.comments')
findOne(@Param('id') id: string) {
  return this.prisma.client.user.findUnique({
    where: { id: +id },
    include: {
      posts: {
        include: { comments: true },
      },
    },
  });
}
```

Paths are exact dot paths from the root model. `@WithDeletedRelations('posts')`
does not automatically include deleted `posts.comments`.

---

## Relation Filters

Top-level reads exclude soft-deleted rows by default. Relation filters extend
that behavior to to-many Prisma relation reads when you opt in:

```typescript
createPrismaSoftDeleteExtension({
  softDeleteModels: ['User', 'Post', 'Comment'],
  relationFilters: true,
  dmmf,
});
```

With `relationFilters: true`, this query:

```typescript
await prisma.user.findMany({
  include: {
    posts: true,
  },
});
```

is sent to Prisma with an active-only relation filter:

```typescript
{
  where: { deletedAt: null },
  include: {
    posts: {
      where: { deletedAt: null },
    },
  },
}
```

Supported in 0.6.0:

- to-many `include` and `select` relation trees
- default mode (`deletedAt: null`)
- `@OnlyDeleted()` / `SoftDeleteContext` only-deleted mode (`deletedAt: { not: null }`)
- `@WithDeleted()` mode, which disables root and relation filtering
- exact relation path escape hatches with `@WithDeletedRelations()`
- `maxDepth` to bound recursive relation traversal

Not supported in 0.6.0:

- to-one relation filtering, because Prisma does not accept `where` in the same shape for to-one includes
- nested write interception

If `relationFilters` is enabled and no DMMF metadata is available, setup throws
`RelationDmmfMissingError`. Pass `dmmf` explicitly or disable relation filters.

---

## Cascade Configuration

Restore uses a **±1 second** window around the parent's deletion time.
A child deleted independently 500 ms earlier can reappear. If your application
requires exact membership, keep cascade disabled and record an operation ID.
Configure the same cascade graph and DMMF on both the extension and the module.

Define parent-to-children relationships to automatically cascade soft-delete and restore operations.

```typescript
SoftDeleteModule.forRoot({
  softDeleteModels: ['User', 'Post', 'Comment'],
  cascade: {
    User: ['Post'],
    Post: ['Comment'],
  },
  maxCascadeDepth: 3,
  dmmf,
  prismaServiceToken: PrismaService,
});
```

When a `User` is soft-deleted, matching non-deleted `Post` records are soft-deleted automatically, and each affected post's matching `Comment` records are soft-deleted as well. Restoring the `User` restores timestamp-matched cascade records up to `maxCascadeDepth` levels deep.

### DMMF metadata with Prisma 7

Cascade and relation-filter lookup require full Prisma DMMF metadata. Prisma 7's
generated runtime model intentionally does not expose all of the relation fields
this package needs, so pass DMMF explicitly when either feature is enabled:

```bash
npm install @prisma/internals@<same-version-as-prisma>
```

```typescript
import { readFileSync } from 'node:fs';
import { getDMMF } from '@prisma/internals';
import { SoftDeleteModule } from '@nestarc/soft-delete';
import { PrismaService } from './prisma.service';

SoftDeleteModule.forRootAsync({
  prismaServiceToken: PrismaService,
  useFactory: async () => {
    const datamodel = readFileSync('prisma/schema.prisma', 'utf8');
    const dmmf = await getDMMF({ datamodel });

    return {
      softDeleteModels: ['User', 'Post'],
      cascade: {
        User: ['Post'],
      },
      dmmf,
      prismaServiceToken: PrismaService,
    };
  },
});
```

`@nestarc/soft-delete` does not depend on `@prisma/internals` at runtime. The
package is an internal Prisma API without semantic-versioning guarantees, so pin
it to the same version as `prisma`, generate metadata during application startup
or build, and keep the explicit `dmmf` boundary in your code.

---

## Events

Enable events and install `@nestjs/event-emitter`:

```bash
npm install --strict-peer-deps @nestjs/event-emitter@3
```

```typescript
// app.module.ts
import { EventEmitterModule } from '@nestjs/event-emitter';

@Module({
  imports: [
    EventEmitterModule.forRoot(),
    SoftDeleteModule.forRoot({
      softDeleteModels: ['User', 'Post'],
      enableEvents: true,
      prismaServiceToken: PrismaService,
    }),
  ],
})
export class AppModule {}
```

Listen to events with `@OnEvent()`:

```typescript
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { SoftDeletedEvent, RestoredEvent, PurgedEvent } from '@nestarc/soft-delete';

@Injectable()
export class AuditListener {
  @OnEvent(SoftDeletedEvent.EVENT_NAME)
  onDeleted(event: SoftDeletedEvent) {
    console.log(`${event.model} soft-deleted by ${event.actorId} at ${event.deletedAt}`);
  }

  @OnEvent(RestoredEvent.EVENT_NAME)
  onRestored(event: RestoredEvent) {
    console.log(`${event.model} restored by ${event.actorId}`);
  }

  @OnEvent(PurgedEvent.EVENT_NAME)
  onPurged(event: PurgedEvent) {
    console.log(`${event.count} ${event.model} records purged (older than ${event.olderThan})`);
  }
}
```

| Event class | `EVENT_NAME` | Payload fields |
|---|---|---|
| `SoftDeletedEvent` | `soft-delete.deleted` | `model`, `where`, `deletedAt`, `actorId`, `count?` |
| `RestoredEvent` | `soft-delete.restored` | `model`, `where`, `actorId`, `count?` |
| `PurgedEvent` | `soft-delete.purged` | `model`, `count`, `olderThan` |

---

## Restore and Bulk Restore

Use `SoftDeleteService.restore()` for a single row and `restoreMany()` for a
bulk restore.

```typescript
await this.softDelete.restore('User', { id: userId });

const result = await this.softDelete.restoreMany('User', {
  where: {
    name: 'guest',
  },
});

console.log(`Restored ${result.count} users`);
```

`restoreMany()` only updates rows where `deletedAt` is not null, clears
`deletedBy` when configured, returns Prisma's `{ count }` result, emits
`RestoredEvent` with `count`, and runs cascade restore per affected parent when
cascade is configured.

---

## Purge (Scheduled Hard-Delete)

Use `SoftDeleteService.purge()` with `@nestjs/schedule` to permanently remove old soft-deleted records on a schedule.

```bash
npm install --strict-peer-deps @nestjs/schedule@5
```

```typescript
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SoftDeleteService } from '@nestarc/soft-delete';

@Injectable()
export class PurgeService {
  constructor(private readonly softDelete: SoftDeleteService) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async purgeOldRecords() {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const users = await this.softDelete.purge('User', { olderThan: thirtyDaysAgo });
    const posts = await this.softDelete.purge('Post', { olderThan: thirtyDaysAgo });

    console.log(`Purged ${users.count} users, ${posts.count} posts`);
  }
}
```

`purge()` also accepts an optional `where` for additional filtering:

```typescript
await this.softDelete.purge('Post', {
  olderThan: thirtyDaysAgo,
  where: { authorId: userId },
});
```

---

## Testing

### Testing entry points since 0.7.5

Version 0.7.5 fixes the packed root/testing boundary: matching CommonJS entry points share their service classes, injection tokens, event emitter and context store, and matching ESM entry points share theirs. Load both entry points with the same module system (`require()` for both, or `import` for both); this does not establish identity between a CommonJS root and an ESM testing entry point.

`TestSoftDeleteModule.register()` now creates the same cascade handler as the production module when `cascade` is configured. Supply the same cascade options and explicit DMMF to the extension and the testing module; missing DMMF fails during module initialization. The module remains a lightweight service fixture, without the production module's HTTP middleware or interceptor.

The example below targets the **0.7.7** build. The earlier **0.7.4** npm tarball bundles separate root/testing service tokens and context stores and does not install a cascade handler in `TestSoftDeleteModule`. If you still use 0.7.4, use `SoftDeleteModule` for integration fixtures and query unextended Prisma delegates when asserting deleted rows.

### Integration example

Use an isolated PostgreSQL test database with `User` and `Post` models that have `deletedAt`, a `Post.authorId` relation to `User`, and the fields used below. Prepare `prismaDmmf` from that schema as described in [DMMF metadata](#dmmf-metadata-with-prisma-7). Each test creates its own rows and deletes only those fixtures afterward.

```typescript
import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  TestSoftDeleteModule,
  expectSoftDeleted,
  expectNotSoftDeleted,
  expectCascadeSoftDeleted,
} from '@nestarc/soft-delete/testing';
import {
  SoftDeleteService,
  createPrismaSoftDeleteExtension,
} from '@nestarc/soft-delete';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { prismaDmmf } from './prisma.dmmf';

const basePrisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL! }),
});
const options = {
  softDeleteModels: ['User', 'Post'],
  cascade: { User: ['Post'] },
  dmmf: prismaDmmf,
};
const prisma = basePrisma.$extends(createPrismaSoftDeleteExtension(options));

describe('UsersService', () => {
  let module: TestingModule;
  let softDelete: SoftDeleteService;
  let userId: string;
  let postIds: string[];

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [TestSoftDeleteModule.register(options, prisma)],
    }).compile();
    softDelete = module.get(SoftDeleteService);
  });

  beforeEach(async () => {
    userId = randomUUID();
    await basePrisma.user.create({
      data: { id: userId, email: `${userId}@example.test`, name: 'Test user' },
    });
    const posts = await Promise.all(['First', 'Second'].map((title) =>
      basePrisma.post.create({ data: { title, authorId: userId } }),
    ));
    postIds = posts.map((post) => post.id);
  });

  afterEach(async () => {
    // Use the unextended client to remove this test's active or deleted rows.
    if (!userId) return;
    await basePrisma.post.deleteMany({ where: { authorId: userId } });
    await basePrisma.user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => {
    try {
      await module?.close();
    } finally {
      await basePrisma.$disconnect();
    }
  });

  it('soft-deletes and restores the same fixture', async () => {
    await prisma.user.delete({ where: { id: userId } });
    await expectSoftDeleted(prisma.user, { id: userId });

    await softDelete.restore('User', { id: userId });
    await expectNotSoftDeleted(prisma.user, { id: userId });
    for (const id of postIds) {
      await expectNotSoftDeleted(prisma.post, { id });
    }
  });

  it('cascades to every expected child', async () => {
    await prisma.user.delete({ where: { id: userId } });
    await expectCascadeSoftDeleted(prisma, 'User', { id: userId }, ['Post']);

    // The generic assertion does not prove that all related children were deleted.
    for (const id of postIds) {
      await expectSoftDeleted(prisma.post, { id });
    }
    const children = await basePrisma.post.findMany({ where: { authorId: userId } });
    expect(children.map((post) => post.id).sort()).toEqual([...postIds].sort());
    expect(children.every((post) => post.deletedAt !== null)).toBe(true);
  });
});
```

`expectSoftDeleted()` and `expectCascadeSoftDeleted()` set the shared filter context around their reads, so matching-format imports can use extended delegates. These helpers do not seed fixtures or install database isolation. Keep unrelated active rows in a broader integration suite to check that the cascade does not affect another parent.

### Assertion helpers

| Helper | Description |
|---|---|
| `expectSoftDeleted(delegate, where, deletedAtField?)` | Asserts the record exists and `deletedAt` is non-null. |
| `expectNotSoftDeleted(delegate, where, deletedAtField?)` | Asserts the record exists and `deletedAt` is null. |
| `expectCascadeSoftDeleted(prisma, parentModel, where, childModels, deletedAtField?)` | Asserts the selected parent is deleted and each named child model has at least one deleted row. It does not check foreign keys or every expected child; assert those fixtures separately. |

### Project validation

Run source checks and packed-consumer checks separately:

```bash
npm run lint
npm test
npm run test:types
npm run test:consumer:testing
npm run test:e2e
npm run test:e2e:cross-package
npm pack --dry-run
```

`npm test` covers the unit-level module, context, extension, cascade, event, and testing-helper behavior. `npm run test:consumer:testing` builds and packs the package, then checks the installed root/testing service identity, shared context, and cascade setup for matching CommonJS and ESM consumers. Source imports alone cannot verify that npm packaging preserves these identities.

`npm run test:e2e` runs against PostgreSQL and covers cascade soft-delete,
cascade restore, purge, lifecycle events, the full NestJS HTTP stack, and the
atomic bridge against the exact published audit-log 0.4.1 and tenancy 0.15.0
baseline in the lockfile. `npm run test:e2e:cross-package` generates the Prisma
test client and runs only that composition suite. The E2E suite creates its tables
with raw SQL and runs files serially because the files share a test database.

The composition runner selects exact published versions or an explicit tenancy
tarball, then builds and packs this soft-delete checkout. Run it with a disposable
PostgreSQL database and Node.js satisfying every selected package's engine range:

```bash
# Defaults: tenancy 0.18.0, audit-log 0.9.1, packed-consumer Prisma 7.10.1.
npm run test:e2e:tenancy-candidate -- \
  --report /tmp/soft-delete-lifecycle-report.json

# Upgrade tenancy first while retaining the previous audit-log release.
npm run test:e2e:tenancy-candidate -- \
  --tenancy-version 0.18.0 --audit-log-version 0.8.0

# An explicit release candidate; no sibling repositories are auto-discovered.
npm run test:e2e:tenancy-candidate -- \
  --tenancy-tarball /absolute/path/to/tenancy-candidate.tgz \
  --audit-log-version 0.9.1 \
  --report /tmp/soft-delete-candidate-report.json

# Retained published baseline, using the same runner.
npm run test:e2e:tenancy-candidate -- \
  --tenancy-version 0.15.0 --audit-log-version 0.4.1
```

`--tenancy-version` and `--tenancy-tarball` are mutually exclusive.
`--tenancy-tarball` alone retains the legacy audit-log development baseline;
select `--audit-log-version 0.9.1` explicitly for the current callback composition.
`--prisma-version` selects the exact Prisma version for the packed consumer; source
E2E tests continue to use this repository's Prisma toolchain.

The runner installs with strict peer resolution and without force or legacy-peer
bypasses. Its report records selected versions, artifact sources and tarball
integrity. The current composition requires the public callback and additionally
checks PostgreSQL RLS isolation, tenant-context rejection, and rollback in a fresh
packed consumer. Baseline versions keep their existing transaction composition.

CI retains the baseline lint, unit tests, public declarations, packed testing
consumer, and PostgreSQL E2E checks. The tenancy-candidate workflow checks the
four peer combinations above, including the generated Prisma client's transaction
types. Manual dispatch selects one exact pair across the same runtimes. An optional
tenancy commit SHA overrides the published tenancy version. Tagged releases check
the baseline and all four pairs with Prisma 7 before `npm publish`.

---

## Unique Constraint Strategy

Standard `@unique` constraints continue to count soft-deleted rows, so reusing a value such as an email can fail after soft-delete. There is no fully portable Prisma-schema-only solution for "unique among active rows"; use a database-specific unique index for the active subset.

For PostgreSQL, add a partial unique index in a migration:

```sql
CREATE UNIQUE INDEX users_email_active_unique
  ON "User" ("email")
  WHERE "deletedAt" IS NULL;
```

Use the mapped table and column names when your schema uses `@@map` or `@map`, such as `users`, `email`, and `deleted_at`.

SQLite also supports a partial unique index:

```sql
CREATE UNIQUE INDEX users_email_active_unique
  ON User (email)
  WHERE deletedAt IS NULL;
```

For MySQL, use a generated column populated only for active rows:

```sql
ALTER TABLE users
  ADD active_email VARCHAR(255)
    GENERATED ALWAYS AS (
      CASE WHEN deleted_at IS NULL THEN email ELSE NULL END
    ) STORED,
  ADD UNIQUE INDEX users_active_email_unique (active_email);
```

Keep the field in your Prisma model and add the database-specific index in a SQL migration. Verify that a second active row with the same value is rejected, then soft-delete the first row and confirm the value can be reused. Normal active-only reads should return only the new active row.

Avoid relying on `@@unique([email, deletedAt])`: in databases where `NULL` values are treated as distinct, that composite index can allow multiple active rows with the same email because active rows all have `deletedAt = NULL`.

---

## Standalone Usage

Use `createPrismaSoftDeleteExtension()` without NestJS — useful in scripts, tests, or non-NestJS projects:

```typescript
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { createPrismaSoftDeleteExtension } from '@nestarc/soft-delete';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter }).$extends(
  createPrismaSoftDeleteExtension({
    softDeleteModels: ['User', 'Post', 'Comment'],
    deletedAtField: 'deletedAt',
    deletedByField: 'deletedBy',
    cascade: {
      User: ['Post'],
      Post: ['Comment'],
    },
    maxCascadeDepth: 3,
  }),
);

// delete is now a soft-delete
await prisma.user.delete({ where: { id: 1 } });

// findMany automatically excludes soft-deleted rows
const activeUsers = await prisma.user.findMany();
```

For Prisma 7 standalone cascade, generate DMMF first and pass it into the extension:

```typescript
import { readFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { getDMMF } from '@prisma/internals';
import { createPrismaSoftDeleteExtension } from '@nestarc/soft-delete';

async function main() {
  const datamodel = readFileSync('prisma/schema.prisma', 'utf8');
  const dmmf = await getDMMF({ datamodel });
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });

  const prisma = new PrismaClient({ adapter }).$extends(
    createPrismaSoftDeleteExtension({
      softDeleteModels: ['User', 'Post'],
      cascade: { User: ['Post'] },
      dmmf,
    }),
  );

  await prisma.user.delete({ where: { id: 1 } });
}

void main();
```

### `SoftDeleteExtensionOptions`

| Option | Type | Default | Description |
|---|---|---|---|
| `softDeleteModels` | `string[]` | — | **Required.** Models to enable soft-delete for. |
| `deletedAtField` | `string` | `'deletedAt'` | Field that stores the soft-delete timestamp. |
| `deletedByField` | `string \| null` | `null` | Field to store actor ID. |
| `cascade` | `Record<string, string[]>` | `undefined` | Parent-to-children cascade map. |
| `maxCascadeDepth` | `number` | `3` | Maximum cascade depth. |
| `dmmf` | `PrismaDmmfLike` | `undefined` | Explicit Prisma DMMF metadata. Required for cascade, relation filters, and custom-PK audited bulk operations. |
| `relationFilters` | `boolean \| { enabled?: boolean; maxDepth?: number }` | `false` | Opt in to active-only filtering for to-many relation `include` / `select` trees. |
| `eventEmitter` | `{ emitSoftDeleted: (event) => void } \| null` | `null` | Optional custom event emitter. |
| `auditLifecycle` | `'atomic-required'` | `undefined` | Require atomic lifecycle integration with an earlier audit-log extension. |
| `auditMaxBatchRecords` | `number` | `1000` | Maximum rows converted to record-level lifecycle mutations. |

---

## Performance

Measured with PostgreSQL 15, Prisma 6, 500 rows, 300 iterations on Apple Silicon:

| Scenario | Avg | P50 | P95 | P99 |
|----------|-----|-----|-----|-----|
| findMany — no extension (500 rows) | 3.11ms | 2.43ms | 5.78ms | 11.40ms |
| **findMany — with soft-delete filter** (250 rows) | **2.01ms** | **1.61ms** | **4.44ms** | **7.48ms** |
| delete — hard delete (baseline) | 0.53ms | 0.52ms | 0.68ms | 0.77ms |
| **delete — soft delete** | **0.54ms** | **0.53ms** | **0.69ms** | **0.77ms** |
| **cascade (User → 3 Posts → 6 Comments)** | **0.56ms** | **0.56ms** | **0.72ms** | **0.76ms** |

In this benchmark, the filtered `findMany` returned 250 rows while the baseline returned 500 rows, so the lower latency reflects less data returned rather than negative extension overhead. Soft delete and hard delete timings were close in this small benchmark; measure in your own schema and workload before using these numbers for capacity planning.

> Reproduce: `docker compose up -d && npm run bench`

---

## FAQ / Troubleshooting

<details>
<summary><b>My <code>delete()</code> still hard-deletes the row — why?</b></summary>

You are calling the raw Prisma client (`prisma.user.delete()`) instead of the extended client. The soft-delete extension only intercepts queries that go through `$extends`. Always call through the extended client:

```typescript
// ❌ Bypasses the extension — hard delete
await this.prisma.user.delete({ where: { id } });

// ✅ Goes through the extension — soft delete
await this.prisma.client.user.delete({ where: { id } });
```

Expose the extended client from your `PrismaService` via a getter (see [Quick Start](#quick-start) step 2).
</details>

<details>
<summary><b>Cascade is not deleting child records — why?</b></summary>

Three things to check:

1. **The child model is listed in `softDeleteModels`.** Cascade only applies to soft-delete-enabled models.
2. **The `cascade` map names parent → child correctly.** `{ User: ['Post'] }` means deleting a `User` cascades to `Post`. Make sure the relation exists in your Prisma schema.
3. **DMMF is provided.** Cascade resolves foreign keys using full Prisma DMMF metadata. Pass `dmmf` explicitly (see [DMMF metadata with Prisma 7](#dmmf-metadata-with-prisma-7)). If it is missing, you will get a `CascadeDmmfMissingError`.
</details>

<details>
<summary><b>How do I perform a real hard-delete on purpose?</b></summary>

Three options, in order of granularity:

```typescript
// 1. Decorator — entire route bypasses soft-delete
@Delete(':id/hard')
@SkipSoftDelete()
hardDelete(@Param('id') id: string) {
  return this.prisma.client.post.delete({ where: { id: +id } });
}

// 2. Service method — single call hard-deletes
await this.softDelete.forceDelete('Post', { id });

// 3. purge() — bulk hard-delete by retention policy
await this.softDelete.purge('Post', { olderThan: thirtyDaysAgo });
```
</details>

<details>
<summary><b>Unique constraints fail when I reuse an email after soft-deleting a user.</b></summary>

This is expected — a plain `@unique` constraint counts soft-deleted rows. Use a database-specific active-row unique index instead of `@@unique([email, deletedAt])`; see [Unique Constraint Strategy](#unique-constraint-strategy).
</details>

<details>
<summary><b>Why are soft-deleted child rows still returned in <code>include</code> results?</b></summary>

Relation filtering is opt-in to preserve 0.4.x query shape. Enable
`relationFilters: true` and pass DMMF metadata to filter to-many relation reads:

```typescript
createPrismaSoftDeleteExtension({
  softDeleteModels: ['User', 'Post'],
  relationFilters: true,
  dmmf,
});
```

Use `@WithDeletedRelations('posts')` when a route should include deleted rows for a specific relation path.
</details>

<details>
<summary><b>How does this work with Prisma 7?</b></summary>

Prisma 7 is the primary tested client generation and PostgreSQL E2E path. Use
the generated client output, a driver adapter, and explicit DMMF for cascade or
relation filtering:

```typescript
import { readFileSync } from 'node:fs';
import { getDMMF } from '@prisma/internals';

const dmmf = await getDMMF({ datamodel: readFileSync('prisma/schema.prisma', 'utf8') });

SoftDeleteModule.forRootAsync({
  prismaServiceToken: PrismaService,
  useFactory: async () => ({
    softDeleteModels: ['User', 'Post'],
    cascade: { User: ['Post'] },
    dmmf,
    prismaServiceToken: PrismaService,
  }),
});
```

This package does **not** depend on `@prisma/internals` at runtime. Pin it to your
Prisma version if you use this metadata path. See [DMMF metadata with Prisma 7](#dmmf-metadata-with-prisma-7).
</details>

<details>
<summary><b>Do soft-delete operations run inside Prisma transactions?</b></summary>

Standalone mode does not create a transaction. For authoritative audit evidence, use
`@nestarc/audit-log` atomic mode, apply audit-log before soft-delete, configure
`auditLifecycle: 'atomic-required'`, and run lifecycle mutations inside
`withAuditTransaction()`. With tenancy 0.16.4 or 0.18.0, wrap its callback with
`tenancyTransactionCallback()` on a lifecycle client without the per-query tenancy
extension. Soft-delete/restore/purge, their record-level audit rows, and cascade
work then commit or roll back together. Calls outside the helper fail closed.
See [Atomic audit-log integration](#atomic-audit-log-integration) for the version
requirements and retained baseline.
</details>

<details>
<summary><b>Are lifecycle events synchronous or asynchronous?</b></summary>

Events are emitted via `@nestjs/event-emitter`, which is **synchronous by default**. To handle them asynchronously without blocking the request, mark your listener async and use the `async` option:

```typescript
@OnEvent(SoftDeletedEvent.EVENT_NAME, { async: true })
async onDeleted(event: SoftDeletedEvent) {
  await this.notifications.softDeleted(event);
}
```

Events are notification-only and may be observed before an outer transaction commits. Use the
atomic audit lifecycle bridge, not an event listener, for authoritative evidence.
</details>

<details>
<summary><b>Can I use a custom field name like <code>deleted_at</code> or <code>removedAt</code>?</b></summary>

Yes. Set the field names in module options:

```typescript
SoftDeleteModule.forRoot({
  softDeleteModels: ['User'],
  deletedAtField: 'removed_at',
  deletedByField: 'removed_by',
  prismaServiceToken: PrismaService,
});
```

The same fields must exist on every model listed in `softDeleteModels`. The package currently does not perform startup schema validation for this; a missing field will surface as a Prisma runtime error when the affected model is queried or updated.
</details>

<details>
<summary><b>How do I restore programmatically without an HTTP request context?</b></summary>

Use `SoftDeleteService.restore()` directly — it does not depend on the HTTP context. Cascade restore happens automatically based on the timestamps recorded at delete time:

```typescript
await this.softDelete.restore('User', { id: userId });
// Posts and Comments soft-deleted within ±1s of the User are restored too.
```

For ad-hoc queries that need to see soft-deleted rows outside a request, wrap the call:

```typescript
await this.softDelete.withDeleted(() => this.prisma.client.user.findMany());
await this.softDelete.onlyDeleted(() => this.prisma.client.user.findMany());
```
</details>

---

## API Reference

### `@nestarc/soft-delete`

| Export | Kind | Description |
|---|---|---|
| `SoftDeleteModule` | Module | NestJS dynamic module. Use `.forRoot()` or `.forRootAsync()`. |
| `SoftDeleteService` | Service | `restore()`, `restoreMany()`, `forceDelete()`, `purge()`, `withDeleted()`, `onlyDeleted()`. |
| `SoftDeleteContext` | Service | AsyncLocalStorage context for filter mode. |
| `createPrismaSoftDeleteExtension` | Function | Creates a Prisma client extension for standalone use. |
| `WithDeleted` | Decorator | Include soft-deleted records in the route handler's queries. |
| `OnlyDeleted` | Decorator | Return only soft-deleted records in the route handler's queries. |
| `SkipSoftDelete` | Decorator | Bypass soft-delete logic in the route handler. |
| `WithDeletedRelations` | Decorator | Include deleted rows for exact to-many relation paths when `relationFilters` is enabled. |
| `SoftDeleteFilterInterceptor` | Interceptor | Reads route metadata and sets the `SoftDeleteContext`. Auto-registered. |
| `SoftDeletedEvent` | Class | Event emitted after a soft-delete. `EVENT_NAME = 'soft-delete.deleted'`. |
| `RestoredEvent` | Class | Event emitted after a restore. `EVENT_NAME = 'soft-delete.restored'`. |
| `PurgedEvent` | Class | Event emitted after a purge. `EVENT_NAME = 'soft-delete.purged'`. |
| `SoftDeleteEventEmitter` | Service | Internal emitter; exposed for advanced use. |
| `SoftDeleteFieldMissingError` | Error | Exported error type reserved for missing soft-delete field validation. Current runtime paths surface missing fields as Prisma errors. |
| `CascadeRelationNotFoundError` | Error | Thrown when a cascade relation cannot be resolved. |
| `CascadeDmmfMissingError` | Error | Thrown when cascade is configured but no Prisma DMMF metadata is available. |
| `RelationDmmfMissingError` | Error | Thrown when relation filters are enabled but no Prisma DMMF metadata is available. |
| `SoftDeleteModuleOptions` | Interface | Options for `forRoot()`. |
| `SoftDeleteModuleAsyncOptions` | Interface | Options for `forRootAsync()`. |
| `SoftDeleteExtensionOptions` | Interface | Options for `createPrismaSoftDeleteExtension()`. |
| `RelationFilterOptions` | Interface | Options for `relationFilters`. |
| `PrismaDmmfLike` | Interface | Minimal DMMF shape accepted by the `dmmf` option. |

### `@nestarc/soft-delete/testing`

| Export | Kind | Description |
|---|---|---|
| `TestSoftDeleteModule` | Module | Lightweight service fixture. Version 0.7.5 shares matching-format runtime identity and creates configured cascade handlers; see [Testing](#testing) for configuration requirements and the 0.7.4 workaround. |
| `expectSoftDeleted` | Function | Assert a record is soft-deleted. |
| `expectNotSoftDeleted` | Function | Assert a record is not soft-deleted. |
| `expectCascadeSoftDeleted` | Function | Assert the selected parent and some deleted rows in each child model; verify all expected relationships separately. |

---

## License

MIT
