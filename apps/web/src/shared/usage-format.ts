import type { Currency } from '@agent-factory/contracts';

const TOKENS_PER_THOUSAND = 1_000;
const TOKENS_PER_MILLION = 1_000_000;
const MILLION_DECIMALS = 1;
const CENT = 0.01;
const CENT_DECIMALS = 2;
const SUB_CENT_DECIMALS = 4;
const SUB_CENT_STEP = 10 ** -SUB_CENT_DECIMALS;
const MONEY_LOCALE = 'en-US';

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

type MoneyFormats = { cent: Intl.NumberFormat; subCent: Intl.NumberFormat };

const moneyFormat = ({ currency, decimals }: { currency: Currency; decimals: number }) =>
  new Intl.NumberFormat(MONEY_LOCALE, {
    style: 'currency',
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

const formatsOf = ({ currency }: { currency: Currency }): MoneyFormats => ({
  cent: moneyFormat({ currency, decimals: CENT_DECIMALS }),
  subCent: moneyFormat({ currency, decimals: SUB_CENT_DECIMALS }),
});

// Keyed by the contract's currencies, so a new one is a type error here until it has formats.
const MONEY_FORMATS: Record<Currency, MoneyFormats> = { USD: formatsOf({ currency: 'USD' }) };

export const formatMoney = ({ amount, currency }: { amount: number; currency: Currency }) => {
  const { cent, subCent } = MONEY_FORMATS[currency];

  if (amount === 0 || amount >= CENT) {
    return cent.format(amount);
  }

  const formatted = subCent.format(amount);

  // A real cost that rounds to nothing must not read as free.
  return formatted === subCent.format(0) ? `<${subCent.format(SUB_CENT_STEP)}` : formatted;
};
