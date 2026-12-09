import { useTranslation } from 'react-i18next';
import pkg from '../../package.json';
import Card from '../components/ui/Card.jsx';

/**
 * AboutPage: project name, version, MCP note (endpoint /mcp) and
 * reference to the planning documents.
 */
export default function AboutPage() {
    const { t } = useTranslation();

    return (
        <>
            <div className="page__head">
                <h1 className="page__title">{t('about.title')}</h1>
                <p className="page__hint">{t('about.description')}</p>
            </div>

            <Card className="about">
                <dl className="about__list">
                    <div className="about__row">
                        <dt>{t('about.version')}</dt>
                        <dd><code>v{pkg.version}</code></dd>
                    </div>
                    <div className="about__row">
                        <dt>{t('about.mcpEndpoint')}</dt>
                        <dd>
                            <code>/mcp</code>
                            <span className="about__hint">{t('about.mcpHint', { endpoint: '/mcp' })}</span>
                        </dd>
                    </div>
                    <div className="about__row">
                        <dt>{t('about.plans')}</dt>
                        <dd>
                            <code>docs/plans/</code>
                            <span className="about__hint">{t('about.plansHint', { path: 'docs/plans/' })}</span>
                        </dd>
                    </div>
                </dl>
            </Card>
        </>
    );
}