import type {
  Address,
  CartItem,
  CategoryItemData,
  Customer,
  Order,
  OrderStatus,
  PaymentMethod,
  Product,
  ReturnRequest,
  ReturnStatus,
  Review,
  TimelineEvent,
} from '@/types/commerce';
import type { CollectionItem } from '@/types/collection';

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  role?: string;
}

export interface PlaceOrderInput {
  contact: { name: string; email: string; phone: string };
  address: Address;
  shippingMethod: string;
  shippingCost: number;
  paymentMethod: PaymentMethod;
  discount: number;
  couponCode?: string;
  customerNote?: string;
  senderPhone?: string;
  transactionId?: string;
  subtotal: number;
  total: number;
}

export interface StoreContextValue {
  isStoreLoading: boolean;
  isProductsLoading?: boolean;
  /**
   * Load products (ids or slugs) into `products` if they are not there yet.
   * `products` is a registry of loaded products, not the whole catalog.
   */
  ensureProducts?: (ids: Array<string | null | undefined>) => Promise<void>;
  /** Put already-fetched products into the registry (e.g. a listing page's results). */
  registerProducts?: (list: Product[]) => void;
  isCategoriesLoading?: boolean;
  isCollectionsLoading?: boolean;
  products: Product[];
  orders: Order[];
  returns: ReturnRequest[];
  reviews: Review[];
  customers: Customer[];
  cart: CartItem[];
  isCartLoading?: boolean;
  wishlist: string[];
  compare: string[];
  recentlyViewed: string[];
  user: User | null;
  setUser: (u: User | null | ((prev: User | null) => User | null)) => void;
  isAuthLoading?: boolean;
  addresses: Address[];
  isAddressesLoading?: boolean;
  refreshAddresses?: () => Promise<void>;
  miniCartOpen: boolean;
  quickViewId: string | null;
  compareOpen: boolean;
  searchOpen: boolean;
  setMiniCartOpen: (v: boolean) => void;
  setQuickViewId: (id: string | null) => void;
  setCompareOpen: (v: boolean) => void;
  setSearchOpen: (v: boolean) => void;
  addToCart: (productId: string, variantId: string, qty?: number) => void;
  updateQty: (key: string, qty: number) => void;
  changeVariant: (key: string, variantId: string) => void;
  removeFromCart: (key: string) => void;
  toggleSaveForLater: (key: string) => void;
  clearCart: () => void;
  wishlistProducts?: Product[];
  isWishlistLoading?: boolean;
  wishlistLoadError?: boolean;
  refreshWishlist?: () => Promise<void>;
  toggleWishlist: (productId: string) => void;
  toggleCompare: (productId: string) => void;
  trackView: (productId: string) => void;
  login: (email: string) => void;
  register: (u: Omit<User, 'id'>) => void;
  logout: () => void;
  saveAddress: (a: Address) => Promise<Address | void> | void;
  deleteAddress: (id: string) => Promise<void> | void;
  setDefaultAddress: (id: string) => Promise<void> | void;
  placeOrder: (input: PlaceOrderInput) => Promise<Order>;
  isOrdersLoading?: boolean;
  /** Total orders of the signed-in customer; `orders` holds only the newest ones */
  ordersTotal?: number;
  refreshOrders?: () => Promise<void>;
  setOrderStatus: (
    orderId: string,
    status: OrderStatus,
    event?: Partial<TimelineEvent> & { courier?: string; tracking?: string }
  ) => void;
  addOrderNote: (orderId: string, text: string, internal: boolean, by: string) => void;
  markCodCollected: (orderId: string, by: string) => void;
  createReturn: (r: Omit<ReturnRequest, 'id' | 'createdAt' | 'timeline' | 'status'>) => ReturnRequest;
  updateReturn: (id: string, status: ReturnStatus, by: string, note?: string) => void;
  saveProduct: (p: Product) => void;
  adjustStock: (productId: string, variantId: string, delta: number) => void;
  updateReview: (id: string, patch: Partial<Review>) => void;
  addReview: (r: Omit<Review, 'id' | 'date' | 'status' | 'helpful'>) => void;
  categories: CategoryItemData[];
  collections: CollectionItem[];
  addCategory: (c: CategoryItemData) => void;
  saveCategory: (key: string, patch: Partial<CategoryItemData>) => void;
  deleteCategory: (key: string) => void;
  addSubcategory: (categoryKey: string, subcategoryName: string) => void;
  removeSubcategory: (categoryKey: string, subcategoryName: string) => void;
  renameSubcategory: (categoryKey: string, oldName: string, newName: string) => void;
  toggleCustomerStatus: (id: string) => void;
}
