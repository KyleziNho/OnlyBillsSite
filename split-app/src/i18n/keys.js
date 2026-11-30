// Every English string the guest page translates, for the generator
// (scripts/i18n-from-ios.mjs) and the coverage test (i18n.test.mjs). Literal t() and
// tx() calls with a string literal are found by scanning src/; this file lists the rest: strings that reach
// t() through a variable, and the ones that stay the same in every language.
import { CURRENCY_NAMES, LINK_CAPABILITIES, METHODS, TEXT, ZELLE_NOTICE } from '../lib/payMethods.js';

/** Copy buttons whose "… again" sentence is its own string (PayoutText.pinnedAgain). */
export const PINNED = ['Copy number', 'Copy email', 'Copy key', 'Copy IBAN', 'Copy alias', 'Copy CLABE', 'Copy card number', 'Copy account number'];

/** Strings passed to t() through a variable. */
export const DYNAMIC_KEYS = [
  // StaticBill fee rows
  'Tax', 'Service', 'Tip', 'Other', 'Discount',
  // Bank words the host's app writes as row labels (Pay.jsx displayLabel)
  'Name', 'Sort code', 'Account number', 'Account', 'Bank',
  // Lines the money engine makes up (bill.js slotName)
  'Item discounts', 'Adjustment',
  ...PINNED.map((p) => `${p} again`),
];

/** What the pay sheet's model words with t() (payMethods.js renderEntry). */
export const payKeys = () => {
  const out = new Set([
    TEXT.filled, TEXT.enter, TEXT.pasted, TEXT.bank, TEXT.pixNote, TEXT.pixKeyHint, TEXT.unknownHint, TEXT.onlyTakes,
    TEXT.cantTake, TEXT.amountLabel, TEXT.copyKey, TEXT.copyNumber, TEXT.pixAgain, TEXT.useKey, ZELLE_NOTICE,
    ...Object.values(CURRENCY_NAMES), ...Object.values(LINK_CAPABILITIES),
  ]);
  for (const m of Object.values(METHODS)) {
    for (const k of ['label', 'payWith', 'capability', 'hint', 'hintEmail', 'pinned', 'pinnedEmail', 'rowLabel', 'rowLabelEmail']) {
      if (m[k]) out.add(m[k]);
    }
  }
  return [...out];
};

/**
 * Brand names, identifiers and fixed local terms: the same in every language (the app marks
 * them shouldTranslate: false or never localises them). Kept as English on purpose.
 */
export const UNTRANSLATED = new Set([
  'Monzo', 'Starling', 'Revolut', 'PayPal', 'Venmo', 'Cash App', 'Swish', 'Zelle', 'Interac e-Transfer', 'Bizum',
  'MB WAY', 'Vipps', 'MobilePay', 'TWINT', 'BLIK', 'Wero', 'IRIS', 'Yape o Plin', 'IBAN', 'Pix', 'Alias', 'CLABE',
  'Bre-B', 'Chave Pix', 'Llave Bre-B', 'Copiar código Pix', 'DuitNow', "Touch 'n Go eWallet", 'PayNow', 'GoPay',
  'OVO', 'DANA', 'ShopeePay',
  // Pure placeholder joins: the same shape in every language the app ships.
  '%@, %@', '%@. %@',
]);
