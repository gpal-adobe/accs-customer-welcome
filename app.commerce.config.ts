import { defineConfig } from "@adobe/aio-commerce-lib-app/config";

export default defineConfig({
  metadata: {
    id: "customer-welcome-notifier",
    displayName: "Customer Welcome Notifier",
    description: "Reacts to heuristically-detected new customer accounts across storefront, Admin, and REST and simulates notifying a configurable external welcome capture service for allowlisted synthetic lab emails only.",
    version: "1.2.1",
  },
  eventing: {
    commerce: [{
      provider: {
        label: "Customer Welcome Events",
        description: "Best-effort customer save notification for synthetic lab accounts.",
      },
      events: [{
        name: "observer.customer_save_commit_after",
        label: "Customer Saved",
        description: "Best-effort customer save event, timestamp equality is not a guaranteed creation signal.",
        fields: [{ name: "email" }, { name: "created_at" }, { name: "updated_at" }],
        runtimeActions: ["welcome-app/notify-new-customer"],
        env: ["saas"],
      }],
    }],
  },
  businessConfig: {
    schema: [{
      name: "welcome_webhook_url",
      type: "url",
      label: "Welcome capture URL",
      description: "HTTPS capture endpoint for allowlisted synthetic lab accounts only.",
      default: "https://aisenseapi.com/services/v1/webhook_capture",
    }],
  },
});
