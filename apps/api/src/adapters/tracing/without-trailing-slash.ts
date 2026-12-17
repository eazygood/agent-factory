const TRAILING_SLASHES = /\/+$/;

export const withoutTrailingSlash = ({ url }: { url: string }): string =>
  url.replace(TRAILING_SLASHES, '');
