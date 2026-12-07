export type TenantPlan = 'starter' | 'growth' | 'enterprise' | 'unknown';

export type TenantPlanState = 'active' | 'trial' | 'past_due' | 'suspended' | 'unknown';

export interface TenantCurrency {
  code: string;
  symbol: string;
  rate: number; // conversion rate against USD/base
  position: 'prefix' | 'suffix';
}

export interface TenantTheme {
  primaryColor: string;
  accentColor: string;
  fontSans: string;
  fontDisplay: string;
  borderRadius: string;
}

export interface TenantModules {
  ecommerce: boolean;
  pos: boolean;
  inventory: boolean;
  analytics: boolean;
  marketing: boolean;
  customDomain: boolean;
}

export interface TenantContact {
  email: string;
  phone: string;
  whatsapp?: string;
  address: string;
  workingHours?: string;
  responseTime?: string;
  supportTeam?: string;
}

export interface Tenant {
  landingConfig?: unknown;
  id: string;
  slug: string;
  name: string;
  tagline: string;
  domain: string;
  customDomain?: string;
  logoUrl?: string;
  faviconUrl?: string;
  plan: TenantPlan;
  planState: TenantPlanState;
  currency: TenantCurrency;
  theme: TenantTheme;
  modules: TenantModules;
  contact: TenantContact;
  announcement?: string;
  announcementEnabled?: boolean;
  authPage?: {
    signInTitle: string;
    signInSubtitle: string;
    signUpTitle: string;
    signUpSubtitle: string;
    imageUrl: string;
    caption: string;
  };
  socials?: {
    facebook?: string;
    instagram?: string;
    twitter?: string;
    youtube?: string;
    tiktok?: string;
  };
  settings?: {
    flags?: { vatRate?: number | string; vatIncl?: boolean; vatShip?: boolean; guest?: boolean };
    vatRate?: number | string;
    vatIncluded?: boolean;
    guestCheckout?: boolean;
    trustPoints?: { title: string; body: string }[];
    authPage?: unknown;
    shipping?: unknown;
    orderNumberFormat?: string;
    seo?: {
      metaTitle?: string;
      metaDescription?: string;
    };
    pm?: { bkash?: boolean; nagad?: boolean; cod?: boolean };
    payment?: {
      bkashNumber?: string;
      bkashType?: string;
      bkashEnabled?: boolean;
      nagadNumber?: string;
      nagadType?: string;
      nagadEnabled?: boolean;
      codEnabled?: boolean;
    };
  };
  shipping?: {
    insideDhaka: number;
    outsideDhaka: number;
    freeDeliveryThreshold?: number;
    insideDhakaEst?: string;
    outsideDhakaEst?: string;
    pickup: boolean;
  } | null;
}
