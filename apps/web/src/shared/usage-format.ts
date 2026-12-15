const TOKENS_PER_THOUSAND = 1_000;
const TOKENS_PER_MILLION = 1_000_000;
const MILLION_DECIMALS = 1;
const CENT_USD = 0.01;
const CENT_DECIMALS = 2;
const SUB_CENT_DECIMALS = 4;
const SUB_CENT_STEP_USD = 10 ** -SUB_CENT_DECIMALS;
const USD_LOCALE = 'en-US';
const USD_CURRENCY = 'USD';

export const formatTokens = ({ tokens }: { tokens: number }) => {
  if (tokens < TOKENS_PER_THOUSAND) {
    return String(tokens);
  }

  const thousands = Math.round(tokens / TOKENS_PER_THOUSAND);

  // 999_500 rounds up to 1000K, so the unit has to change there instead.
  if (thousands < TOKENS_PER_THOUSAND) {
    return `${thousands}K`;
  }

  // Number() drops the trailing zero, so 1_000_000 reads 1M and not 1.0M.
  return `${Number((tokens / TOKENS_PER_MILLION).toFixed(MILLION_DECIMALS))}M`;
};

const usdFormat = ({ decimals }: { decimals: number }) =>
  new Intl.NumberFormat(USD_LOCALE, {
    style: 'currency',
    currency: USD_CURRENCY,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

const CENT_FORMAT = usdFormat({ decimals: CENT_DECIMALS });
const SUB_CENT_FORMAT = usdFormat({ decimals: SUB_CENT_DECIMALS });

export const formatUsd = ({ usd }: { usd: number }) => {
  if (usd === 0 || usd >= CENT_USD) {
    return CENT_FORMAT.format(usd);
  }

  const formatted = SUB_CENT_FORMAT.format(usd);

  // A real cost that rounds to nothing must not read as free.
  return formatted === SUB_CENT_FORMAT.format(0)
    ? `<${SUB_CENT_FORMAT.format(SUB_CENT_STEP_USD)}`
    : formatted;
};
