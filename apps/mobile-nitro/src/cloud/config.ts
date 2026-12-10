// BrainCode has no relay or account service of its own yet, so cloud sign-in stays off.
export const CLERK_PUBLISHABLE_KEY = "";
export const CLERK_RELAY_JWT_TEMPLATE = "";
export const RELAY_URL = "";
export const cloudConfigured = CLERK_PUBLISHABLE_KEY !== "" && RELAY_URL !== "";
