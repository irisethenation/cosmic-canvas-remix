import { useState } from "react";
import { initializePaddle, getPaddlePriceId } from "@/lib/paddle";

export interface CheckoutOptions {
  priceId: string;
  /** Already-resolved payment price, when the server has handed it out. */
  paddlePriceId?: string;
  quantity?: number;
  customerEmail?: string;
  customData?: Record<string, string>;
  successUrl?: string;
  discountCode?: string;
}

export function usePaddleCheckout() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openCheckout = async (options: CheckoutOptions) => {
    setLoading(true);
    setError(null);
    try {
      await initializePaddle();
      const paddlePriceId = options.paddlePriceId ?? await getPaddlePriceId(options.priceId);

      window.Paddle.Checkout.open({
        items: [{ priceId: paddlePriceId, quantity: options.quantity ?? 1 }],
        customer: options.customerEmail ? { email: options.customerEmail } : undefined,
        customData: options.customData,
        ...(options.discountCode ? { discountCode: options.discountCode } : {}),
        settings: {
          displayMode: "overlay",
          successUrl: options.successUrl || `${window.location.origin}/checkout/success`,
          allowLogout: false,
          variant: "one-page",
        },
      });
    } catch (e) {
      console.error("Checkout failed to open:", e);
      setError(e instanceof Error ? e.message : "Checkout could not be opened");
    } finally {
      setLoading(false);
    }
  };

  return { openCheckout, loading, error };
}
