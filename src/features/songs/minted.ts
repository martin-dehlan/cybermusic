/**
 * Whether a song may have been minted (#104). The mint transaction runs in the user's wallet
 * and the client reports "minted" afterwards, which can fail or never happen. So a song counts
 * as possibly minted as soon as its NFT metadata exists: a token may point at its files. Such a
 * song is never deleted and its mix, cover and metadata are never replaced or unpinned.
 * Account deletion (features/account) uses the same rule in SQL.
 */
export function mayBeMinted(status: string, metaUrl: string | null | undefined): boolean {
  return status === "minted" || status === "meta" || !!metaUrl;
}
