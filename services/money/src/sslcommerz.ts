/**
 * SSLCommerz hosted checkout (FR-10.3, TDD §11): bKash, Nagad, Rocket and cards on SSLCommerz's own page, so
 * Rally never sees card details (PCI SAQ-A). A payment counts only after the Order Validation API confirms it,
 * which also works locally: no public URL is needed for the IPN.
 */
export interface SslcommerzConfig {
  storeId: string;
  storePassword: string;
  sandbox: boolean;
}

export interface CheckoutRequest {
  tranId: string;
  amountMinor: number;
  currency: string;
  productName: string;
  customer: { name: string; email: string; phone: string };
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
}

export interface Validation {
  valid: boolean;
  tranId: string;
  amountMinor: number;
  currency: string;
}

export function sslcommerzFromEnv(env: Record<string, string | undefined>): SslcommerzConfig | null {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) return null;
  return {
    storeId: env.SSLCOMMERZ_STORE_ID,
    storePassword: env.SSLCOMMERZ_STORE_PASSWORD,
    // Real money only on live, and only when switched on there (docs/ENVIRONMENTS.md).
    sandbox: !(env.RALLY_ENV === "live" && env.SSLCOMMERZ_LIVE === "true"),
  };
}

const minorToMajor = (m: number) => (m / 100).toFixed(2);
const majorToMinor = (s: string) => Math.round(Number(s) * 100);

export function sslcommerz(cfg: SslcommerzConfig, fetcher: typeof fetch = fetch) {
  const base = cfg.sandbox ? "https://sandbox.sslcommerz.com" : "https://securepay.sslcommerz.com";
  return {
    /** Starts a checkout session; returns the page to send the client to. */
    async startCheckout(r: CheckoutRequest): Promise<string> {
      const form = new URLSearchParams({
        store_id: cfg.storeId,
        store_passwd: cfg.storePassword,
        total_amount: minorToMajor(r.amountMinor),
        currency: r.currency,
        tran_id: r.tranId,
        success_url: r.successUrl,
        fail_url: r.failUrl,
        cancel_url: r.cancelUrl,
        ipn_url: r.ipnUrl,
        product_name: r.productName,
        product_category: "event",
        product_profile: "non-physical-goods",
        shipping_method: "NO",
        cus_name: r.customer.name,
        cus_email: r.customer.email,
        cus_phone: r.customer.phone,
        cus_add1: "N/A",
        cus_city: "Dhaka",
        cus_country: "Bangladesh",
      });
      const res = await fetcher(`${base}/gwprocess/v4/api.php`, { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as {
        status?: string;
        GatewayPageURL?: string;
        failedreason?: string;
      };
      if (data.status !== "SUCCESS" || !data.GatewayPageURL) {
        throw new Error(`SSLCommerz refused the checkout: ${data.failedreason ?? res.status}`);
      }
      return data.GatewayPageURL;
    },

    /** Asks SSLCommerz whether a payment really went through (never trust the redirect alone). */
    async validate(valId: string): Promise<Validation> {
      const q = new URLSearchParams({
        val_id: valId,
        store_id: cfg.storeId,
        store_passwd: cfg.storePassword,
        format: "json",
      });
      const res = await fetcher(`${base}/validator/api/validationserverAPI.php?${q}`);
      const d = (await res.json().catch(() => ({}))) as {
        status?: string;
        tran_id?: string;
        amount?: string;
        currency?: string;
        currency_type?: string;
      };
      return {
        valid: d.status === "VALID" || d.status === "VALIDATED",
        tranId: d.tran_id ?? "",
        amountMinor: d.amount ? majorToMinor(d.amount) : 0,
        currency: d.currency_type ?? d.currency ?? "",
      };
    },
  };
}

export type SslcommerzClient = ReturnType<typeof sslcommerz>;
