import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Moon, Sun } from 'lucide-react';

const THEME_KEY = 'ui.theme';

/** System preference (prefers-color-scheme) as the default theme. */
function getSystemTheme() {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
        return 'dark';
    }
    return 'light';
}

/** Current theme: data-theme attribute → localStorage → system. */
function getCurrentTheme() {
    const attr = document.documentElement.dataset.theme;
    if (attr === 'light' || attr === 'dark') return attr;
    try {
        const stored = localStorage.getItem(THEME_KEY);
        if (stored === 'light' || stored === 'dark') return stored;
    } catch {
        // localStorage unavailable → system preference
    }
    return getSystemTheme();
}

/**
 * Toggles between light/dark and persists the choice (localStorage).
 * The `data-theme` attribute on <html> controls the CSS variables.
 */
export default function ThemeToggle() {
    const { t } = useTranslation();
    const [theme, setTheme] = useState(getCurrentTheme);

    const toggle = () => {
        const next = theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        try {
            localStorage.setItem(THEME_KEY, next);
        } catch {
            // ignore
        }
        setTheme(next);
    };

    return (
        <button
            type="button"
            className="iconbtn"
            onClick={toggle}
            aria-label={t('theme.toggle')}
            title={t('theme.toggle')}
        >
            {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
        </button>
    );
}