import type { NextConfig } from "next";

// Let the dev server accept this Codespace's own forwarded URL.
const { CODESPACE_NAME, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: domain } = process.env;

const config: NextConfig = {
  allowedDevOrigins:
    CODESPACE_NAME && domain ? [`${CODESPACE_NAME}-3000.${domain}`] : [],
};

export default config;
