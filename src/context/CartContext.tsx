import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { CartItem, CartContextType, Product } from '../types';

const CartContext = createContext<CartContextType | null>(null);

// Persistido para que el pedido no se pierda si el cliente vuelve de Mercado Pago sin pagar.
const STORAGE_KEY = 'feria-cart';

function loadItems(): CartItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (i): i is CartItem =>
        !!i &&
        typeof i === 'object' &&
        typeof i.product?.id === 'string' &&
        typeof i.product?.name === 'string' &&
        typeof i.product?.price === 'number',
    );
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(loadItems);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Sin storage (modo privado, cuota llena): el carrito sigue andando en memoria.
    }
  }, [items]);

  const addItem = (product: Product) => {
    setItems((prev) => {
      if (prev.find((i) => i.product.id === product.id)) return prev;
      return [...prev, { product }];
    });
  };

  const removeItem = (productId: string) => {
    setItems((prev) => prev.filter((i) => i.product.id !== productId));
  };

  const clearCart = () => setItems([]);

  const isInCart = (productId: string) =>
    items.some((i) => i.product.id === productId);

  const totalItems = items.length;
  const totalPrice = items.reduce((sum, i) => sum + i.product.price, 0);

  return (
    <CartContext.Provider
      value={{ items, addItem, removeItem, clearCart, totalItems, totalPrice, isInCart }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
