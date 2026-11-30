"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { CheckoutInput, ProductDTO } from "@/contracts";
import {
  hasUnconfirmedPriceChanges as selectHasUnconfirmedPriceChanges,
  hasUnavailableCartItems as selectHasUnavailableCartItems,
} from "@/lib/cart/cart-reconciliation";
import { cartReducer } from "@/lib/cart/cart-reducer";
import { selectCartItemCount } from "@/lib/cart/cart-selectors";
import {
  createEmptyCartStorage,
  parseCartStorage,
  readCartStorage,
  serializeCart,
  writeCartStorage,
} from "@/lib/cart/cart-storage";
import type { CartItem, CartItemSnapshot } from "@/lib/cart/cart-types";
import { CART_STORAGE_KEY } from "@/lib/cart/cart-types";

export type CartPricingStatus = "idle" | "loading" | "verified" | "error";

type CartContextValue = {
  items: readonly CartItem[];
  itemCount: number;
  isHydrated: boolean;
  pricingStatus: CartPricingStatus;
  hasUnconfirmedPriceChanges: boolean;
  hasUnavailableItems: boolean;
  addItem: (item: CartItemSnapshot) => boolean;
  increment: (variantId: string) => void;
  decrement: (variantId: string) => void;
  removeItem: (variantId: string) => void;
  clearCart: () => void;
  reconcilePrices: () => Promise<void>;
  acknowledgePriceChanges: () => void;
  reconcileSubmittedItems: (
    items: ReadonlyArray<CheckoutInput["items"][number]>,
  ) => void;
};

const CartContext = createContext<CartContextValue | null>(null);

function getBrowserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, dispatch] = useReducer(cartReducer, []);
  const [isHydrated, markHydrated] = useReducer(() => true, false);
  const [pricingStatus, setPricingStatus] = useState<CartPricingStatus>("idle");
  const isHydratedRef = useRef(false);
  const lastSerializedRef = useRef<string | null>(null);

  useEffect(() => {
    const storage = getBrowserStorage();
    const stored = storage
      ? readCartStorage(storage)
      : {
          payload: createEmptyCartStorage(),
          serialized: serializeCart([]),
        };
    lastSerializedRef.current = stored.serialized;
    dispatch({ type: "replace", items: stored.payload.items });
    isHydratedRef.current = true;
    markHydrated();
  }, []);

  useEffect(() => {
    if (!isHydrated) return;

    const serialized = serializeCart(items);
    if (serialized === lastSerializedRef.current) return;

    const storage = getBrowserStorage();
    if (storage && writeCartStorage(storage, serialized)) {
      lastSerializedRef.current = serialized;
    }
  }, [isHydrated, items]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== CART_STORAGE_KEY) return;
      const storage = getBrowserStorage();
      if (event.storageArea !== null && event.storageArea !== storage) return;

      if (event.newValue === null) {
        const serialized = serializeCart([]);
        lastSerializedRef.current = serialized;
        dispatch({ type: "replace", items: [] });
        return;
      }

      const parsed = parseCartStorage(event.newValue);
      if (!parsed.ok) return;

      lastSerializedRef.current = parsed.serialized;
      dispatch({ type: "replace", items: parsed.payload.items });
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const addItem = useCallback((item: CartItemSnapshot) => {
    if (!isHydratedRef.current) return false;
    dispatch({ type: "add", item });
    return true;
  }, []);

  const increment = useCallback((variantId: string) => {
    if (!isHydratedRef.current) return;
    dispatch({ type: "increment", variantId });
  }, []);

  const decrement = useCallback((variantId: string) => {
    if (!isHydratedRef.current) return;
    dispatch({ type: "decrement", variantId });
  }, []);

  const removeItem = useCallback((variantId: string) => {
    if (!isHydratedRef.current) return;
    dispatch({ type: "remove", variantId });
  }, []);

  const clearCart = useCallback(() => {
    if (!isHydratedRef.current) return;
    dispatch({ type: "clear" });
  }, []);

  const reconcileSubmittedItems = useCallback(
    (submittedItems: ReadonlyArray<CheckoutInput["items"][number]>) => {
      if (!isHydratedRef.current) return;
      dispatch({ type: "reconcileSubmitted", items: submittedItems });
    },
    [],
  );

  const reconcilePrices = useCallback(async () => {
    if (!isHydratedRef.current) return;
    if (typeof globalThis.fetch !== "function") {
      setPricingStatus("error");
      return;
    }
    setPricingStatus("loading");
    try {
      const response = await globalThis.fetch("/api/products", {
        cache: "no-store",
      });
      if (!response.ok) {
        setPricingStatus("error");
        return;
      }
      const data: unknown = await response.json();
      if (!Array.isArray(data)) {
        setPricingStatus("error");
        return;
      }
      dispatch({ type: "reconcileCatalog", products: data as ProductDTO[] });
      setPricingStatus("verified");
    } catch {
      setPricingStatus("error");
    }
  }, []);

  const acknowledgePriceChanges = useCallback(() => {
    if (!isHydratedRef.current) return;
    dispatch({ type: "acknowledgePriceChanges" });
  }, []);

  const hasUnconfirmedPriceChanges = useMemo(
    () => selectHasUnconfirmedPriceChanges(items),
    [items],
  );
  const hasUnavailableItems = useMemo(
    () => selectHasUnavailableCartItems(items),
    [items],
  );

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      itemCount: selectCartItemCount(items),
      isHydrated,
      pricingStatus,
      hasUnconfirmedPriceChanges,
      hasUnavailableItems,
      addItem,
      increment,
      decrement,
      removeItem,
      clearCart,
      reconcilePrices,
      acknowledgePriceChanges,
      reconcileSubmittedItems,
    }),
    [
      acknowledgePriceChanges,
      addItem,
      clearCart,
      decrement,
      hasUnconfirmedPriceChanges,
      hasUnavailableItems,
      increment,
      isHydrated,
      items,
      pricingStatus,
      reconcilePrices,
      reconcileSubmittedItems,
      removeItem,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const cart = useContext(CartContext);
  if (!cart) throw new Error("useCart must be used within CartProvider.");
  return cart;
}
