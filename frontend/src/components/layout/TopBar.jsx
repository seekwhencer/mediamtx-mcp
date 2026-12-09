import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import ThemeToggle from '../ui/ThemeToggle.jsx';
import LanguageSwitcher from '../ui/LanguageSwitcher.jsx';
import { titleKeyForPath } from './navItems.js';

/**
 * TopBar: current page title + language/theme switches.
 */
export default function TopBar() {
    const { t } = useTranslation();
    const location = useLocation();

    return (
        <header className="topbar">
            <h1 className="topbar__title">{t(titleKeyForPath(location.pathname))}</h1>
            <div className="topbar__actions">
                <LanguageSwitcher />
                <ThemeToggle />
            </div>
        </header>
    );
}