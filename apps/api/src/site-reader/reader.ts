import { readCompanySite, type ReadSiteResult } from './site.js';

export type SiteReaderInput = {
  url: string;
  signal: AbortSignal;
  allowPrivateNetwork: boolean;
};

/** Leitor injetável: produção usa o leitor real; testes usam um leitor falso. */
export type SiteReader = (input: SiteReaderInput) => Promise<ReadSiteResult>;

export function createSiteReader(): SiteReader {
  return (input) =>
    readCompanySite(input.url, {
      signal: input.signal,
      allowPrivateNetwork: input.allowPrivateNetwork,
    });
}
