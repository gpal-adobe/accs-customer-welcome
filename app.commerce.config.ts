import { defineConfig } from "@adobe/aio-commerce-lib-app/config";

export default defineConfig({
  metadata: {
    id: "customer-welcome-notifier",
    displayName: "Customer Welcome Notifier",
    description: "Reacts to heuristically-detected new customer accounts across storefront, Admin, and REST and simulates notifying a configurable external welcome capture service for allowlisted synthetic lab emails only.",
    version: "1.3.0",
  },
  adminUi: {
    menu: {
      id: "welcome_history",
      label: "Welcome delivery history",
      description: "Read-only synthetic welcome delivery history.",
      pageTitle: "Welcome delivery history",
      parentMenu: "customers",
      aclProtected: true,
    },
  },
  installation: {
      customInstallationSteps: [{
        name: "Set up welcome history",
        description: "Create required database indexes; fail installation on setup failure.",
        script: "./scripts/setup-history.js",
      }],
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
        fields: [{ name: "id" }, { name: "email" }, { name: "created_at" }, { name: "updated_at" }],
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
