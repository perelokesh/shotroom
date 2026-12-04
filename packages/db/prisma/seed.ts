import { createPrismaClient } from '../src/index';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.');
}

const prisma = createPrismaClient(databaseUrl);

try {
  // Safe to run many times: the studio is found by its slug and created only once.
  const company = await prisma.company.upsert({
    where: { slug: 'demo-studio' },
    update: {},
    create: { name: 'Demo Studio', slug: 'demo-studio' },
  });
  console.log(`Demo studio ready: ${company.name} (${company.id})`);
} finally {
  await prisma.$disconnect();
}
