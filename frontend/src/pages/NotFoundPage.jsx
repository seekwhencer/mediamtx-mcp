import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

/**
 * NotFoundPage: fallback for unknown paths (route `*`).
 */
export default function NotFoundPage() {
    const { t } = useTranslation();

    return (
        <div className="notfound">
            <p className="notfound__code" aria-hidden="true">404</p>
            <h1 className="notfound__title">{t('notfound.title')}</h1>
            <p className="notfound__text">{t('notfound.text')}</p>
            <Link className="btn btn--primary" to="/dashboard">{t('notfound.back')}</Link>
        </div>
    );
}