export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  image: string;
  lqip?: string;
  gallery?: string[];
  category: Category;
  size?: string;
  condition: 'Excelente' | 'Muy bueno' | 'Bueno';
  available: boolean;
}

export type Category =
  | 'Ropa Mujer'
  | 'Ropa Hombre'
  | 'Ropa Niños'
  | 'Calzado'
  | 'Accesorios'
  | 'Hogar';

export interface CartItem {
  product: Product;
}

export interface CartContextType {
  items: CartItem[];
  addItem: (product: Product) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
  totalItems: number;
  totalPrice: number;
  isInCart: (productId: string) => boolean;
}

// ===== Checkout con Mercado Pago =====
export type Delivery = 'retiro' | 'envio';

export interface Buyer {
  name: string;
  phone: string;
  delivery: Delivery;
  address?: string;
}

/** Lo que se guarda en sessionStorage antes de ir a Mercado Pago, para mostrar el resultado. */
export interface LastOrder {
  orderId: string;
  code: string;
  items: { name: string; size?: string; price: number }[];
  total: number;
  buyer: Buyer;
}