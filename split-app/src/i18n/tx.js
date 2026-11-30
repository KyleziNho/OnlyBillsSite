// t() for sentences with something rich in them (a bold name, rolling money): the
// translation decides where each piece goes, so word order stays the translator's.
//   tx('Join as %@', <span className="btn-name">Ana</span>)
//   txFill(t('Pay {payee} {amount}'), { payee: 'Kyle', amount: <Money … /> })
import { Fragment, createElement } from 'react';
import { t } from './t.js';

const MARK = /\uE000(\d+)\uE001/g;
const rich = (a) => a != null && typeof a === 'object';

const split = (text, nodes) => {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(MARK)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(createElement(Fragment, { key: `n${out.length}` }, nodes[Number(m[1])]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
};

/** t() whose arguments may be React nodes. Numbers and strings format as usual. */
export const tx = (key, ...args) => {
  if (!args.some(rich)) return t(key, ...args);
  const text = t(key, ...args.map((a, i) => (rich(a) ? `\uE000${i}\uE001` : a)));
  return split(text, args);
};

/** Fills a {name} template (payMethods' wording) with strings or React nodes. */
export const txFill = (template, values) => {
  const nodes = [];
  const text = String(template).replace(/\{(\w+)\}/g, (whole, name) => {
    const v = values[name];
    if (v == null) return whole;
    if (!rich(v)) return String(v);
    nodes.push(v);
    return `\uE000${nodes.length - 1}\uE001`;
  });
  return nodes.length ? split(text, nodes) : text;
};
