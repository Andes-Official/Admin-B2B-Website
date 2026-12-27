import { describe, expect, it } from "vitest";
import { getPortalEnvironment, isPortalPreviewHost } from "../portalEnv";

describe("portalEnv", () => {
  it("returns production for live portal domains and empty host", () => {
    for (const host of ["admin.andes.co.in", "manager.andes.co.in", "andes.co.in", ""]) {
      expect(isPortalPreviewHost(host)).toBe(false);
      expect(getPortalEnvironment(host)).toBe("production");
    }
  });

  it("returns preview for nested, hyphenated, vercel, and local hosts", () => {
    const previewHosts = [
      "preview.admin.andes.co.in",
      "admin.preview.andes.co.in",
      "preview.manager.andes.co.in",
      "manager.preview.andes.co.in",
      "preview-admin.andes.co.in",
      "admin-preview.andes.co.in",
      "b2b-website-git-preview-andes-projects-5240ea26.vercel.app",
      "localhost",
      "127.0.0.1",
    ];
    for (const host of previewHosts) {
      expect(isPortalPreviewHost(host)).toBe(true);
      expect(getPortalEnvironment(host)).toBe("preview");
    }
  });
});
