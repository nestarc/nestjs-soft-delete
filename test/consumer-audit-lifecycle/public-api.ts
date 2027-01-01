import { createAuditExtension, type AuditTransactionMethods } from '@nestarc/audit-log';
import { createPrismaSoftDeleteExtension } from '@nestarc/soft-delete';
import { tenancyTransactionCallback, type TenancyService } from '@nestarc/tenancy';
import { Prisma, type PrismaClient, type Document } from './generated';

// Compile the documented audit-owned transaction with the actual generated delegate.
declare const base: PrismaClient;
declare const tenancy: TenancyService;
const client = base
  .$extends(
    createAuditExtension({
      consistency: 'atomic-required',
      trackedModels: ['Document'],
      tenantRequired: true,
      tenantResolver: () => tenancy.getCurrentTenantOrThrow(),
      databaseMapping: { Document: { tableName: 'documents' } },
      prismaModule: { Prisma },
    }),
  )
  .$extends(
    createPrismaSoftDeleteExtension({
      softDeleteModels: ['Document'],
      auditLifecycle: 'atomic-required',
    }),
  );

const owner = client as unknown as Pick<
  AuditTransactionMethods<Prisma.TransactionClient>,
  'withAuditTransaction'
>;
const deleted: Promise<Document> = owner.withAuditTransaction(
  tenancyTransactionCallback(tenancy, (tx: Prisma.TransactionClient) =>
    tx.document.delete({ where: { id: 'a' } }),
  ),
);
void deleted;
