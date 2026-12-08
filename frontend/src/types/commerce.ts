export type { CategoryKey, ProductStatus, ColorOption, Variant, Product } from './product';

export interface CategoryItemData {
  key: string;
  name: string;
  image: string;
  blurb: string;
  subcategories: string[];
  /** Slugs of `subcategories`, same order (used for API calls such as reorder). */
  subcategoryKeys?: string[];
  parentKey?: string;
  seoTitle?: string;
  seoDescription?: string;
  status?: 'published' | 'draft' | 'hidden';
  /** Product count from the backend (database categories only) */
  productCount?: number;
  /** Product count per subcategory name, from the backend */
  subcategoryCounts?: Record<string, number>;
}

export interface CartItem {
  key: string;
  productId: string;
  variantId: string;
  qty: number;
  savedForLater?: boolean;
}

export type OrderStatus =
  | 'pending_payment'
  | 'confirmed'
  | 'processing'
  | 'packed'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'return_requested'
  | 'returned'
  | 'refunded'
  | 'partially_refunded'
  | 'failed'
  | 'unknown';

export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'partially_paid'
  | 'refunded'
  | 'partially_refunded'
  | 'unknown';

export type PaymentMethod = 'bkash' | 'nagad' | 'sslcommerz' | 'stripe' | 'cod' | 'unknown';

export type FulfillmentStatus = 'unfulfilled' | 'partial' | 'fulfilled' | 'unknown';

export interface Address {
  id: string;
  label: string;
  name: string;
  phone: string;
  line1: string;
  area: string;
  district: string;
  isDefaultShipping?: boolean;
  isDefaultBilling?: boolean;
}

export interface OrderItem {
  /** Order line id (from the server) */
  id?: string;
  productId: string;
  variantId: string;
  title: string;
  image: string;
  color: string;
  size: string;
  sku: string;
  price: number;
  qty: number;
  /** Units of this line still waiting for stock (pre-order) */
  backorderedQty?: number;
}

export interface TimelineEvent {
  at: string;
  label: string;
  by?: string;
  note?: string;
}

export interface PaymentAttempt {
  id: string;
  method: PaymentMethod;
  amount: number;
  status: PaymentStatus;
  ref: string;
  senderPhone?: string;
  transactionId?: string;
  at: string;
}

export interface OrderNote {
  text: string;
  internal: boolean;
  by: string;
  at: string;
}

export interface Order {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  email: string;
  phone: string;
  createdAt: string;
  updatedAt?: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  shipping: number;
  tax: number;
  total: number;
  refunded: number;
  couponCode?: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  status: OrderStatus;
  fulfillmentStatus: FulfillmentStatus;
  shippingAddress: Address;
  shippingMethod: string;
  courier?: string;
  tracking?: string;
  timeline: TimelineEvent[];
  attempts: PaymentAttempt[];
  notes: OrderNote[];
  channel: 'online' | 'manual';
  codCollected?: boolean;
  customerNote?: string;
}

export type ReturnStatus =
  | 'requested'
  | 'approved'
  | 'rejected'
  | 'in_transit'
  | 'received'
  | 'refunded'
  | 'exchanged';

export type ReturnResolution = 'refund' | 'exchange';

export interface ReturnRequest {
  id: string;
  orderNumber: string;
  customerName: string;
  items: { title: string; image: string; qty: number; price: number; size: string; color: string }[];
  reason: string;
  details: string;
  photos: number;
  resolution: ReturnResolution;
  status: ReturnStatus;
  createdAt: string;
  amount: number;
  timeline: TimelineEvent[];
  inspectionNote?: string;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  district: string;
  orders: number;
  spent: number;
  lastOrder: string;
  joined: string;
  tags: string[];
  segment: 'VIP' | 'Loyal' | 'New' | 'At risk' | 'Wholesale';
  status: 'active' | 'inactive';
  marketingConsent: boolean;
  avatar?: string;
}

export type { ReviewStatus, Review } from './review';

export type AdminRole = 'owner' | 'manager' | 'fulfillment';
export type PlanState = 'active' | 'grace' | 'suspended';

export type AdminModule =
  | 'dashboard'
  | 'orders'
  | 'products'
  | 'categories'
  | 'collections'
  | 'brands'
  | 'inventory'
  | 'customers'
  | 'reviews'
  | 'discounts'
  | 'shipping'
  | 'payments'
  | 'returns'
  | 'analytics'
  | 'reports'
  | 'content'
  | 'theme'
  | 'staff'
  | 'media'
  | 'notifications'
  | 'settings'
  | 'audit';

export type PermissionAction =
  | 'view'
  | 'create'
  | 'update'
  | 'delete'
  | 'publish'
  | 'export'
  | 'refund'
  | 'settings';

export interface SupportTicket {
  id: string;
  subject: string;
  orderNumber?: string;
  status: 'open' | 'awaiting' | 'resolved' | 'closed' | 'pending';
  updatedAt: string;
  messages: { from: 'customer' | 'agent'; name: string; text: string; at: string }[];
}
