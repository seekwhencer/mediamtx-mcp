import { Activity, Info, LayoutDashboard, ScrollText, Settings, Wrench } from 'lucide-react';

/**
 * Sidebar navigation entries.
 * labelKey = i18n key (see locales/*.json), icon = lucide icon.
 */
export const NAV_ITEMS = [
    { to: '/dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
    { to: '/tools', labelKey: 'nav.tools', icon: Wrench },
    {
        to: '/settings',
        labelKey: 'nav.settings',
        icon: Settings,
        children: [
            { to: '/settings/server', labelKey: 'nav.settingsServer' },
            { to: '/settings/mediamtx', labelKey: 'nav.settingsMediamtx' },
            { to: '/settings/mcp', labelKey: 'nav.settingsMcp' }
        ]
    },
    { to: '/logs', labelKey: 'nav.logs', icon: ScrollText },
    { to: '/requests', labelKey: 'nav.requests', icon: Activity },
    { to: '/about', labelKey: 'nav.about', icon: Info }
];

/**
 * Returns the i18n key of the page title for a path URL.
 * @param {string} pathname
 * @returns {string}
 */
export function titleKeyForPath(pathname) {
    for (const item of NAV_ITEMS) {
        if (pathname === item.to || pathname.startsWith(`${item.to}/`)) {
            return item.labelKey;
        }
    }
    return 'app.title';
}