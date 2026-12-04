import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcrypt';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PERMISSION_CODES } from '../src/permissions/permission-catalog.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

async function main() {
  const org = await prisma.organization.upsert({
    where: { id: '00000000-0000-0000-0000-000000000001' },
    update: {},
    create: {
      id: '00000000-0000-0000-0000-000000000001',
      name: 'Demo Distribution LLC',
    },
  });

  const region = await prisma.region.upsert({
    where: { organizationId_name: { organizationId: org.id, name: 'Ташкент' } },
    update: {},
    create: { organizationId: org.id, name: 'Ташкент' },
  });

  let adminRole = await prisma.role.findFirst({
    where: { organizationId: org.id, name: 'Администратор' },
    include: { permissions: true },
  });
  if (!adminRole) {
    adminRole = await prisma.role.create({
      data: {
        organizationId: org.id,
        name: 'Администратор',
        permissions: {
          create: PERMISSION_CODES.map((code) => ({ permissionCode: code, scope: 'COMPANY' as const })),
        },
      },
      include: { permissions: true },
    });
  } else {
    // Top up any permission codes added to the catalog since this role was first seeded
    // (e.g. products.* in Sprint 4) — re-running the seed should never leave the demo
    // admin missing access to newly built modules.
    const existingCodes = new Set(adminRole.permissions.map((p) => p.permissionCode));
    const missingCodes = PERMISSION_CODES.filter((code) => !existingCodes.has(code));
    if (missingCodes.length > 0) {
      await prisma.rolePermission.createMany({
        data: missingCodes.map((code) => ({ roleId: adminRole!.id, permissionCode: code, scope: 'COMPANY' as const })),
      });
    }
  }

  // Example of a scoped, limited role per спецификация §64.
  let managerRole = await prisma.role.findFirst({ where: { organizationId: org.id, name: 'Менеджер' } });
  if (!managerRole) {
    managerRole = await prisma.role.create({
      data: {
        organizationId: org.id,
        name: 'Менеджер',
        permissions: {
          create: [
            { permissionCode: 'clients.view', scope: 'OWN' },
            { permissionCode: 'clients.create', scope: 'OWN' },
            { permissionCode: 'orders.view', scope: 'OWN' },
            { permissionCode: 'orders.create', scope: 'OWN' },
          ],
        },
      },
    });
  }

  // The weighbridge operator: ships goods by weighing trucks, sees no prices, clients or debts.
  const operatorRole = await prisma.role.findFirst({ where: { organizationId: org.id, name: 'Оператор весов' } });
  if (!operatorRole) {
    await prisma.role.create({
      data: {
        organizationId: org.id,
        name: 'Оператор весов',
        permissions: {
          create: ['weighing.view', 'weighing.manage'].map((code) => ({ permissionCode: code, scope: 'COMPANY' as const })),
        },
      },
    });
  }

  // The guard at the gate: the only one who sees a truck arrive, so the only one who queues it.
  const guardRole = await prisma.role.findFirst({ where: { organizationId: org.id, name: 'Охранник' } });
  if (!guardRole) {
    await prisma.role.create({
      data: {
        organizationId: org.id,
        name: 'Охранник',
        permissions: {
          create: ['weighing.view', 'weighing.arrive'].map((code) => ({ permissionCode: code, scope: 'COMPANY' as const })),
        },
      },
    });
  }

  // A second approver (Sprint 10): approval and credit-limit notifications skip the person who
  // triggered them, so with `admin` as the only approver nobody would ever receive one.
  let directorRole = await prisma.role.findFirst({ where: { organizationId: org.id, name: 'Руководитель' } });
  if (!directorRole) {
    directorRole = await prisma.role.create({
      data: {
        organizationId: org.id,
        name: 'Руководитель',
        permissions: {
          create: [
            'clients.view',
            'orders.view',
            'products.view',
            'products.price.edit',
            'clients.plan.edit',
            'suppliers.view',
            'cash.view',
            'warehouse.view',
            'weighing.view',
            'weighing.release',
            'finance.debt.view',
            'finance.credit_limit.edit',
            'bonuses.view',
            'approvals.view',
            'approvals.approve',
          ].map((code) => ({ permissionCode: code, scope: 'COMPANY' as const })),
        },
      },
    });
  }

  await prisma.user.upsert({
    where: { organizationId_login: { organizationId: org.id, login: 'director' } },
    update: { roleId: directorRole.id },
    create: {
      organizationId: org.id,
      fullName: 'Директор Демо',
      login: 'director',
      passwordHash: await bcrypt.hash('director12345', 12),
      regionId: region.id,
      roleId: directorRole.id,
    },
  });

  const passwordHash = await bcrypt.hash('admin12345', 12);
  await prisma.user.upsert({
    where: { organizationId_login: { organizationId: org.id, login: 'admin' } },
    update: { roleId: adminRole.id },
    create: {
      organizationId: org.id,
      fullName: 'Admin Admin',
      login: 'admin',
      passwordHash,
      regionId: region.id,
      roleId: adminRole.id,
    },
  });

  console.log('Seed complete. Login: admin / admin12345 (role: Администратор)');
  console.log(`Example limited role also seeded: "Менеджер" (id: ${managerRole.id})`);
  console.log('Second approver: director / director12345 (role: Руководитель)');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
