import 'dotenv/config';
import { PrismaClient } from '../generated/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { seedAdmin } from './admin.seed';
import { seedCategories } from './category.seed';
import { seedBrands } from './brand.seed';
import { seedCollections } from './collection.seed';
import { seedProducts } from './product.seed';
import { seedDiscounts } from './discount.seed';
import { seedCustomers } from './customer.seed';
import { seedOrders } from './order.seed';
import { seedContent } from './content.seed';
import { seedNotificationTemplates } from './notification.seed';
import { parseSeedDemoData } from './seed-options';

const connectionString =
    process.env.DATABASE_URL || process.env['DATABASE_URL'];
if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

async function main() {
    const seedDemoData = parseSeedDemoData(process.env.SEED_DEMO_DATA);
    if (seedDemoData && process.env.NODE_ENV === 'production') {
        throw new Error('Refusing to run demo data seeds when NODE_ENV=production');
    }

    console.log('--- Starting Database Seeding ---');

    await seedAdmin(prisma);

    if (seedDemoData) {
        await seedCategories(prisma);
        await seedBrands(prisma);
        await seedCollections(prisma);
        await seedProducts(prisma);
        await seedCustomers(prisma);
        await seedDiscounts(prisma);
        await seedOrders(prisma);
        await seedContent(prisma);
        await seedNotificationTemplates(prisma);
        console.log('--- Demo data seeding completed successfully! ---');
    } else {
        console.log('SEED_DEMO_DATA is false; skipped demo catalog, customer, order, and content seeds.');
    }
}

main()
    .catch((e) => {
        console.error('Seeding failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });