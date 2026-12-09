import { useTranslation } from 'react-i18next';
import { Globe } from 'lucide-react';
import Select from './Select.jsx';

const LANGS = [
    { code: 'de', label: 'DE' },
    { code: 'en', label: 'EN' }
];

/**
 * Language switcher (DE/EN); persisted via localStorage (see i18n.js).
 */
export default function LanguageSwitcher() {
    const { i18n, t } = useTranslation();
    const current = (i18n.resolvedLanguage || i18n.language || 'en').split('-')[0];

    return (
        <label className="langswitch" title={t('language.label')}>
            <Globe size={15} aria-hidden="true" />
            <Select
                value={current}
                onChange={(e) => i18n.changeLanguage(e.target.value)}
                aria-label={t('language.label')}
                className="langswitch__select"
            >
                {LANGS.map((l) => (
                    <option key={l.code} value={l.code}>
                        {l.label}
                    </option>
                ))}
            </Select>
        </label>
    );
}