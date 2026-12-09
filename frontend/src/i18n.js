import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

import de from './locales/de.json';
import en from './locales/en.json';

const LANG_KEY = 'ui.lang';
const SUPPORTED = ['de', 'en'];

/**
 * Determines the language: stored → navigator → English.
 * @returns {string} Language code ('de' | 'en')
 */
function detectLng() {
    try {
        const stored = localStorage.getItem(LANG_KEY);
        if (stored && SUPPORTED.includes(stored)) return stored;
    } catch {
        // localStorage unavailable (e.g. private mode) → navigator
    }
    const nav = (typeof navigator !== 'undefined' && navigator.language) || '';
    return nav.toLowerCase().startsWith('de') ? 'de' : 'en';
}

i18next.use(initReactI18next).init({
    resources: {
        de: { translation: de },
        en: { translation: en }
    },
    lng: detectLng(),
    fallbackLng: 'en',
    supportedLngs: SUPPORTED,
    interpolation: {
        escapeValue: false // React already escapes (XSS)
    },
    react: {
        useSuspense: false // resources are synchronous in the bundle → no Suspense needed
    }
});

// Persist the language so the switcher survives reloads.
i18next.on('languageChanged', (lng) => {
    try {
        localStorage.setItem(LANG_KEY, lng);
    } catch {
        // ignore
    }
});

export default i18next;