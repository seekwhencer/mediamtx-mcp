import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { NAV_ITEMS } from './navItems.js';

/**
 * Sidebar: brand area + navigation (NavLink with active state).
 */
export default function Sidebar() {
    const { t } = useTranslation();

    return (
        <aside className="sidebar">
            <div className="sidebar__brand">
                <span className="sidebar__logo" aria-hidden="true">MTX</span>
                <span className="sidebar__name">mediamtx-mcp</span>
            </div>
            <nav className="sidebar__nav" aria-label={t('nav.main')}>
                <ul className="sidebar__list">
                    {NAV_ITEMS.map((item) => {
                        const Icon = item.icon;
                        return (
                            <li key={item.to}>
                                <NavLink
                                    to={item.to}
                                    className={({ isActive }) => `sidebar__link${isActive ? ' is-active' : ''}`}
                                >
                                    <Icon size={16} className="sidebar__link-icon" aria-hidden="true" />
                                    <span>{t(item.labelKey)}</span>
                                </NavLink>
                                {item.children && (
                                    <ul className="sidebar__sublist">
                                        {item.children.map((child) => (
                                            <li key={child.to}>
                                                <NavLink
                                                    to={child.to}
                                                    className={({ isActive }) => `sidebar__link sidebar__link--sub${isActive ? ' is-active' : ''}`}
                                                >
                                                    <span>{t(child.labelKey)}</span>
                                                </NavLink>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </li>
                        );
                    })}
                </ul>
            </nav>
        </aside>
    );
}