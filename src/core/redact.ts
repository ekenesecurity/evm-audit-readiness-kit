/**
 * Redacts RPC URLs and embedded credentials/API keys so secrets never leak
 * into terminal summaries, JSON exports, or Markdown PR comments.
 */
const URL_PATTERN = /\b(https?|wss?):\/\/[^\s"'`<>)\]]+/gi;

export function redactUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    const hasPathSecret = parsed.pathname.length > 1;
    const hasQuerySecret = parsed.search.length > 0;
    const hasAuth = Boolean(parsed.username || parsed.password);
    const hostPort = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
    if (hasPathSecret || hasQuerySecret || hasAuth) {
      return `${parsed.protocol}//${hostPort}/[REDACTED]`;
    }
    return `${parsed.protocol}//${hostPort}`;
  } catch {
    return "[REDACTED_URL]";
  }
}

export function redactText(text: string, knownSecretUrl?: string): string {
  let out = text;
  if (knownSecretUrl && knownSecretUrl.trim().length > 0) {
    const escaped = knownSecretUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "g"), redactUrl(knownSecretUrl));
  }
  out = out.replace(URL_PATTERN, (match) => {
    if (match.endsWith("/[REDACTED")) {
      return match;
    }
    const lower = match.toLowerCase();
    const looksLikeRpcOrSecret =
      lower.includes("alchemy") ||
      lower.includes("infura") ||
      lower.includes("quiknode") ||
      lower.includes("quicknode") ||
      lower.includes("ankr") ||
      lower.includes("drpc") ||
      lower.includes("llamarpc") ||
      lower.includes("rpc") ||
      lower.includes("api_key") ||
      lower.includes("apikey") ||
      lower.includes("token=") ||
      lower.includes("key=") ||
      /\/v\d\/[a-z0-9_-]{12,}/i.test(match) ||
      /\/\/[^/\s]+:[^@\s]+@/.test(match);
    return looksLikeRpcOrSecret ? redactUrl(match) : match;
  });
  return out;
}
