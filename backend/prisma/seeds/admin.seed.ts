import {
    PrismaClient,
    UserRole,
    UserStatus,
} from '../generated/client';
import * as bcrypt from 'bcrypt';

export async function seedAdmin(prisma: PrismaClient) {
    const configuredEmail = process.env.OWNER_EMAIL?.trim();
    const configuredPassword = process.env.OWNER_PASSWORD;
    const configuredName = process.env.OWNER_NAME?.trim();
    const configuredTenantSlug = process.env.OWNER_TENANT_SLUG?.trim();

    if (
        !configuredEmail ||
        !configuredPassword ||
        configuredPassword.length < 12 ||
        !configuredName ||
        !configuredTenantSlug
    ) {
        throw new Error(
            'Admin seeding requires OWNER_EMAIL, OWNER_NAME, OWNER_TENANT_SLUG, and an OWNER_PASSWORD of at least 12 characters.',
        );
    }

    const ownerTenant = await prisma.tenant.findUnique({
        where: { slug: configuredTenantSlug },
    });
    if (!ownerTenant) {
        throw new Error(`Owner tenant "${configuredTenantSlug}" was not found`);
    }

    const ownerEmail = configuredEmail;
    const plainPassword = configuredPassword;
    const ownerName = configuredName;

    const hashedPassword = await bcrypt.hash(plainPassword, 10);

    const owner = await prisma.user.upsert({
        where: { email: ownerEmail },
        update: {
            name: ownerName,
            role: UserRole.OWNER,
            status: UserStatus.ACTIVE,
            password: hashedPassword,
        },
        create: {
            name: ownerName,
            email: ownerEmail,
            password: hashedPassword,
            role: UserRole.OWNER,
            status: UserStatus.ACTIVE,
        },
    });

    console.log(`Owner user seeded: ${owner.email} (${owner.name})`);

    // Assign owner as OWNER of the explicitly configured tenant.
    await prisma.tenantMember.upsert({
        where: {
            tenantId_userId: {
                tenantId: ownerTenant.id,
                userId: owner.id,
            },
        },
        update: {
            isOwner: true,
            status: 'active',
        },
        create: {
            tenantId: ownerTenant.id,
            userId: owner.id,
            isOwner: true,
            status: 'active',
        },
    });

    // Seed default standard tenant roles
    const defaultRoles = [
        {
            name: 'Store Manager',
            description: 'Runs daily operations incl. orders, catalog, customers, and discounts.',
            isSystem: true,
            permissions: {
                dashboard: ['view'],
                orders: ['view', 'create', 'update', 'delete'],
                returns: ['view', 'create', 'update'],
                payments: ['view'],
                products: ['view', 'create', 'update', 'delete'],
                categories: ['view', 'create', 'update', 'delete'],
                collections: ['view', 'create', 'update', 'delete'],
                brands: ['view', 'create', 'update', 'delete'],
                inventory: ['view', 'create', 'update'],
                customers: ['view', 'create', 'update'],
                reviews: ['view', 'update', 'delete'],
                discounts: ['view', 'create', 'update', 'delete'],
                shipping: ['view', 'update'],
                theme: ['view', 'update'],
                content: ['view', 'create', 'update', 'delete'],
                media: ['view', 'create', 'update', 'delete'],
                analytics: ['view'],
                reports: ['view'],
                notifications: ['view'],
                audit: ['view'],
            },
        },
        {
            name: 'Fulfillment Staff',
            description: 'Processes, packs, and ships orders; manages inventory stock.',
            isSystem: true,
            permissions: {
                dashboard: ['view'],
                orders: ['view', 'update'],
                returns: ['view', 'update'],
                inventory: ['view', 'update'],
                shipping: ['view', 'update'],
                customers: ['view'],
            },
        },
        {
            name: 'Customer Care',
            description: 'Views orders and customers, handles returns, inquiries, and reviews.',
            isSystem: true,
            permissions: {
                dashboard: ['view'],
                orders: ['view', 'update'],
                returns: ['view', 'update'],
                customers: ['view', 'update'],
                reviews: ['view', 'update', 'delete'],
            },
        },
        {
            name: 'Content Editor',
            description: 'Manages catalog items, pages, blogs, and media assets.',
            isSystem: true,
            permissions: {
                dashboard: ['view'],
                products: ['view', 'create', 'update'],
                categories: ['view', 'create', 'update'],
                collections: ['view', 'create', 'update'],
                brands: ['view', 'create', 'update'],
                theme: ['view', 'update'],
                content: ['view', 'create', 'update', 'delete'],
                media: ['view', 'create', 'update', 'delete'],
            },
        },
    ];

    for (const r of defaultRoles) {
        await prisma.tenantRole.upsert({
            where: {
                tenantId_name: {
                    tenantId: ownerTenant.id,
                    name: r.name,
                },
            },
            update: {
                description: r.description,
                permissions: r.permissions,
            },
            create: {
                tenantId: ownerTenant.id,
                name: r.name,
                description: r.description,
                isSystem: r.isSystem,
                permissions: r.permissions,
            },
        });
    }

    console.log(`Owner linked as OWNER to tenant ${ownerTenant.slug} and default roles seeded`);
}