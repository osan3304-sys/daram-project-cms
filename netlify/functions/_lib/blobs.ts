import { getDeployStore, getStore } from "@netlify/blobs";
import { getEnv } from "./http.js";

/**
 * Returns a private, strongly-consistent Netlify Blobs store isolated by deploy context.
 * - Production uses a site-wide persistent store (`daram-attachments-prod`).
 * - Deploy Previews and branch deploys use deploy-scoped stores so previews NEVER touch production attachments.
 * - Local `netlify dev` uses a local sandboxed store (`daram-attachments-local`).
 */
export function getAttachmentsStore() {
  const ctx = getEnv("CONTEXT").toLowerCase();
  if (ctx === "production") {
    return getStore({ name: "daram-attachments-prod", consistency: "strong" });
  }
  if (ctx === "deploy-preview" || ctx === "branch-deploy") {
    return getDeployStore({ name: "daram-attachments-preview", consistency: "strong" });
  }
  return getStore({ name: "daram-attachments-local", consistency: "strong" });
}
