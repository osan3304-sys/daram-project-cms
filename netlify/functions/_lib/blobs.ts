import { getDeployStore, getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";

/**
 * Returns a private, strongly-consistent Netlify Blobs store isolated by runtime deploy context.
 * Uses `context.deploy.context` (Netlify Functions Context API) instead of non-guaranteed env vars.
 * - `production` uses the site-wide persistent store (`daram-attachments-prod`).
 * - `deploy-preview`, `branch-deploy`, `dev`, or any missing/unknown context fails closed to a
 *   deploy-scoped store (`getDeployStore`) so non-production never shares site-wide attachments.
 */
export function getAttachmentsStore(context?: Context) {
  const deployContext = (context?.deploy?.context || "").trim().toLowerCase();
  if (deployContext === "production") {
    return getStore({ name: "daram-attachments-prod", consistency: "strong" });
  }
  return getDeployStore({ name: "daram-attachments-preview", consistency: "strong" });
}
