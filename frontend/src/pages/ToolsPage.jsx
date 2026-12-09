import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { getMcpTools } from '../api/client.js';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';
import Button from '../components/ui/Button.jsx';

/**
 * A list entry (tool or prompt) with an expandable JSON schema.
 *
 * @param {object} props
 * @param {{name: string, description: string, enabled: boolean, schema?: object, argsSchema?: object}} props.entry
 * @param {string} props.schemaKey - Field name of the schema ('schema' for tools, 'argsSchema' for prompts)
 */
function ToolEntry({ entry, schemaKey }) {
    const { t } = useTranslation();
    const schema = entry?.[schemaKey];

    return (
        <li className="tool">
            <div className="tool__head">
                <code className="tool__name">{entry.name}</code>
                <Badge variant={entry.enabled ? 'success' : 'muted'}>
                    {entry.enabled ? t('tools.enabled') : t('tools.disabled')}
                </Badge>
            </div>
            {entry.description && <p className="tool__desc">{entry.description}</p>}
            {schema && (
                <details className="tool__schema">
                    <summary>{t('tools.schema')}</summary>
                    <pre>{JSON.stringify(schema, null, 2)}</pre>
                </details>
            )}
        </li>
    );
}

/**
 * ToolsPage: list of MCP tools and prompts from GET /api/mcp/tools —
 * name, description, enabled badge and expandable JSON schema.
 */
export default function ToolsPage() {
    const { t } = useTranslation();
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await getMcpTools());
            setError(null);
        } catch (err) {
            setError(err);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    if (error) {
        return (
            <>
                <div className="page__head">
                    <h1 className="page__title">{t('tools.title')}</h1>
                    <p className="page__hint">{t('tools.hint')}</p>
                </div>
                <div className="banner banner--error" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{error.message}</span>
                    <Button onClick={load}><RefreshCw size={14} aria-hidden="true" /> {t('common.retry')}</Button>
                </div>
            </>
        );
    }

    return (
        <>
            <div className="page__head">
                <h1 className="page__title">{t('tools.title')}</h1>
                <p className="page__hint">{t('tools.hint')}</p>
            </div>

            {loading && !data ? (
                <div className="page__state">{t('common.loading')}</div>
            ) : (
                <div className="tools">
                    <Card title={`${t('tools.groupTools')} (${data?.tools?.length ?? 0})`}>
                        {data?.tools?.length ? (
                            <ul className="tool-list">
                                {data.tools.map((tool) => (
                                    <ToolEntry key={tool.name} entry={tool} schemaKey="schema" />
                                ))}
                            </ul>
                        ) : (
                            <p className="page__state">{t('tools.empty')}</p>
                        )}
                    </Card>

                    <Card title={`${t('tools.groupPrompts')} (${data?.prompts?.length ?? 0})`}>
                        {data?.prompts?.length ? (
                            <ul className="tool-list">
                                {data.prompts.map((prompt) => (
                                    <ToolEntry key={prompt.name} entry={prompt} schemaKey="argsSchema" />
                                ))}
                            </ul>
                        ) : (
                            <p className="page__state">{t('tools.empty')}</p>
                        )}
                    </Card>
                </div>
            )}
        </>
    );
}