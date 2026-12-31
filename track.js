// Counts how the page is used. Sends nothing off the live site, where analytics.js does not start PostHog.
// Never pass text that someone typed or that the model wrote.
export function track(event, about) { globalThis.posthog?.capture?.(event, about); }
