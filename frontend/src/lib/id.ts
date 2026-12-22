/** A random id. crypto.randomUUID only exists on HTTPS pages, and the archive is often opened over plain HTTP at home. */
export function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}
