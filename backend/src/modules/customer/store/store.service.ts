import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { ResponseHelper } from '../../../common/helpers/response.helper';
import {
  CreateProductAlertDto,
  SubscribeNewsletterDto,
} from './dto/store-engagement.dto';

function jsonText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

@Injectable()
export class StoreService {
  constructor(private readonly prisma: PrismaService) {}

  // 1. Fetch public store identity, branding, and contact details
  async getPublicStoreInfo(tenantId?: string) {
    if (!tenantId) throw new NotFoundException('Store information not found');

    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, status: 'ACTIVE', deletedAt: null },
    });

    if (!tenant) {
      throw new NotFoundException('Store information not found');
    }

    // No mock contact/social fallbacks — empty if admin has not configured them
    const contactObj = (tenant.contact as Record<string, unknown>) || {};
    const publicContact = {
      email: jsonText(contactObj.email),
      phone: jsonText(contactObj.phone),
      whatsapp: jsonText(contactObj.whatsapp),
      address: jsonText(contactObj.address),
      workingHours: jsonText(contactObj.workingHours),
      responseTime: jsonText(contactObj.responseTime),
      supportTeam: jsonText(contactObj.supportTeam),
    };

    const socialsObj = (tenant.socials as Record<string, unknown>) || {};
    const publicSocials = {
      facebook: jsonText(socialsObj.facebook),
      instagram: jsonText(socialsObj.instagram),
      twitter: jsonText(socialsObj.twitter),
      youtube: jsonText(socialsObj.youtube),
      tiktok: jsonText(socialsObj.tiktok),
    };

    const existingSettings = (tenant.settings as Record<string, unknown>) || {};
    const settings = existingSettings;

    const publicData = {
      id: tenant.id,
      name: tenant.name,
      domain: tenant.domain,
      customDomain: tenant.customDomain,
      plan: tenant.plan,
      planState: tenant.planState,
      landingConfig: tenant.landingConfig,
      slug: tenant.slug,
      tagline: tenant.tagline || null,
      logo: tenant.logo || null,
      favicon: tenant.favicon || null,
      currency: tenant.currency || 'BDT',
      currencySymbol: tenant.currencySymbol || '৳',
      currencyPosition: tenant.currencyPosition || 'prefix',
      contact: publicContact,
      socials: publicSocials,
      announcement: tenant.announcement,
      announcementEnabled: tenant.announcementEnabled,
      theme: tenant.theme,
      modules: tenant.modules,
      settings,
    };

    return ResponseHelper.success(
      publicData,
      'Public store information retrieved successfully',
    );
  }

  async subscribeNewsletter(
    tenantId: string | undefined,
    dto: SubscribeNewsletterDto,
  ) {
    if (!tenantId) throw new NotFoundException('Store information not found');

    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.customerProfile.findUnique({
      where: { tenantId_email: { tenantId, email } },
      select: { id: true, tags: true },
    });

    if (existing) {
      const nextTags = existing.tags.includes('newsletter')
        ? existing.tags
        : [...existing.tags, 'newsletter'];
      await this.prisma.customerProfile.update({
        where: { id: existing.id },
        data: { marketingConsent: true, tags: nextTags, deletedAt: null },
      });
    } else {
      const fallbackName = email.split('@')[0] || 'Subscriber';
      await this.prisma.customerProfile.create({
        data: {
          tenantId,
          email,
          name: fallbackName,
          marketingConsent: true,
          tags: ['newsletter'],
        },
      });
    }

    return ResponseHelper.success(
      { subscribed: true },
      'Subscribed to store updates',
    );
  }

  async createProductAlert(
    tenantId: string | undefined,
    dto: CreateProductAlertDto,
  ) {
    if (!tenantId) throw new NotFoundException('Store information not found');

    const product = await this.prisma.product.findFirst({
      where: {
        id: dto.productId,
        tenantId,
        status: 'PUBLISHED',
        deletedAt: null,
      },
      select: { id: true, title: true, slug: true },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const contact = dto.contact.trim();
    const isEmail = /^\S+@\S+\.\S+$/.test(contact);
    const normalizedPhone = contact
      .replace(/[\s()-]/g, '')
      .replace(/^\+?880/, '0');
    const isPhone = /^01[3-9]\d{8}$/.test(normalizedPhone);
    if (!isEmail && !isPhone) {
      throw new BadRequestException(
        'Enter a valid email address or mobile number',
      );
    }

    const existingCustomer = isEmail
      ? await this.prisma.customerProfile.findUnique({
          where: {
            tenantId_email: { tenantId, email: contact.toLowerCase() },
          },
          select: { id: true },
        })
      : await this.prisma.customerProfile.findFirst({
          where: { tenantId, phone: normalizedPhone, deletedAt: null },
          select: { id: true },
        });

    const variantInfo = [dto.color, dto.size].filter(Boolean).join(' / ');
    const alertLabel =
      dto.type === 'stock' ? 'Back-in-stock alert' : 'Price drop alert';
    const subject = `${alertLabel}: ${product.title}${variantInfo ? ` (${variantInfo})` : ''}`;

    const ticket = await this.prisma.supportTicket.create({
      data: {
        tenantId,
        customerId: existingCustomer?.id ?? null,
        subject: subject.slice(0, 180),
        status: 'open',
        messages: {
          create: {
            from: 'customer',
            name: contact,
            text: `${alertLabel} requested for "${product.title}" (${product.slug})${variantInfo ? ` — variant: ${variantInfo}` : ''}. Contact: ${contact}`,
          },
        },
      },
      select: { id: true, status: true },
    });

    // Structured copy so the shopper can be emailed automatically when the
    // variant is back in stock (one open alert per contact and variant)
    const email = isEmail ? contact.toLowerCase() : null;
    const duplicate = await this.prisma.productAlert.findFirst({
      where: {
        tenantId,
        productId: product.id,
        type: dto.type,
        contact: isEmail ? email! : normalizedPhone,
        color: dto.color || null,
        size: dto.size || null,
        notifiedAt: null,
      },
      select: { id: true },
    });
    if (!duplicate) {
      await this.prisma.productAlert.create({
        data: {
          tenantId,
          productId: product.id,
          type: dto.type,
          contact: isEmail ? email! : normalizedPhone,
          email,
          color: dto.color || null,
          size: dto.size || null,
        },
      });
    }

    return ResponseHelper.created(
      { id: ticket.id, type: dto.type },
      'Alert saved — we will notify you.',
    );
  }
}
