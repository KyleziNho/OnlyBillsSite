// The open page's language for components: { lang, picker, pick(code) } (App.jsx), null
// outside a table. The pill (components/Language.jsx) reads it.
import { createContext, useContext } from 'react';

export const LanguageContext = createContext(null);
export const useLanguage = () => useContext(LanguageContext);
