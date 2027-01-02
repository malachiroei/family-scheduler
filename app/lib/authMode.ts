/** Exact match only. Any other value, including unset, keeps the board locked. */
export const isAuthDisabled = () => process.env.AUTH_DISABLED === "true";
