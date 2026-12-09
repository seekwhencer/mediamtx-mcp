import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { useRequestMonitorStream } from '../hooks/useRequestMonitorStream.js';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';
import Select from '../components/ui/Select.jsx';

/**
 * Formats an ISO timestamp locally (full), '—' if invalid/empty.
 * @param {string} [iso]
 * @returns {string}
 */
function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

/**
 * Formats an ISO timestamp locally as time (compact), '—' if invalid/empty.
 * @param {string} [iso]
 * @returns {string}
 */
function formatClock(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString();
}

/**
 * Badge variant for an HTTP status code:
 * 2xx → success, 4xx → warn, 5xx → error, otherwise muted.
 * @param {number} [status]
 * @returns {'success'|'warn'|'error'|'muted'}
 */
function statusVariant(status) {
    if (!Number.isFinite(status)) return 'muted';
    if (status >= 200 && status < 300) return 'success';
    if (status >= 400 && status < 500) return 'warn';
    if (status >= 500) return 'error';
    return 'muted';
}

/**
 * Feed entry: compact row (time, client, route, status, duration) with
 * expandable details (request/response preview). Without preview/stream
 * the row stays static (no expandable section).
 *
 * @param {object} props
 * @param {object} props.entry - Request record from the monitor snapshot
 * @param {object} [props.client] - resolved client for the clientKey (name/UA/IP)
 */
function FeedEntry({ entry, client }) {
    const { t } = useTranslation();
    const label = client?.name || client?.userAgent || client?.ip || entry.clientKey || '—';
    const hasDetails = entry.streamed || entry.requestPreview || entry.responsePreview;

    const row = (
        <span className="req-entry__row">
            <span className="req-entry__time" title={entry.at}>{formatClock(entry.at)}</span>
            <span className="req-entry__client" title={entry.clientKey}>{label}</span>
            <code className="req-entry__route">{entry.method} {entry.path}</code>
            {entry.rpcMethod ? <Badge variant="info">{t('requests.rpcBadge', { method: entry.rpcMethod })}</Badge> : null}
            <Badge variant={statusVariant(entry.status)}>{entry.status}</Badge>
            <span className="req-entry__duration">
                {Number.isFinite(entry.durationMs) ? t('requests.duration', { ms: entry.durationMs }) : '—'}
            </span>
            {entry.streamed ? <Badge variant="info">{t('requests.streamed')}</Badge> : null}
            {entry.truncated ? <Badge variant="warn">{t('requests.truncated')}</Badge> : null}
        </span>
    );

    if (!hasDetails) {
        return (
            <li className="req-entry">
                <div className="req-entry__summary">{row}</div>
            </li>
        );
    }

    return (
        <li className="req-entry">
            <details>
                <summary className="req-entry__summary">{row}</summary>
                <div className="req-entry__body">
                    {entry.streamed ? <p className="req-entry__notice">{t('requests.streamNotice')}</p> : null}
                    {entry.requestPreview ? (
                        <div>
                            <span className="req-entry__label">{t('requests.requestPreview')}</span>
                            <pre>{entry.requestPreview}</pre>
                        </div>
                    ) : null}
                    {entry.responsePreview ? (
                        <div>
                            <span className="req-entry__label">{t('requests.responsePreview')}</span>
                            <pre>{entry.responsePreview}</pre>
                        </div>
                    ) : null}
                </div>
            </details>
        </li>
    );
}

/**
 * RequestsPage: request monitor — client overview and live feed of the
 * captured HTTP requests (API + MCP) from `ws(s)://…/requests`.
 * The server pushes a snapshot on connect and complete updates on changes
 * (throttled) — no polling, auto-reconnect in the hook.
 * Filter by client via dropdown or by clicking a client card;
 * feed entries with a preview are expandable.
 */
export default function RequestsPage() {
    const { t } = useTranslation();
    const { data, connected, error } = useRequestMonitorStream();
    const [clientFilter, setClientFilter] = useState('all');

    const clients = data?.clients ?? [];
    const requests = data?.requests ?? [];

    // Client mapping for the feed entries (name/UA resolution per clientKey).
    const clientByKey = useMemo(() => new Map(clients.map((c) => [c.key, c])), [clients]);

    const visible = useMemo(
        () => (clientFilter === 'all' ? requests : requests.filter((r) => r.clientKey === clientFilter)),
        [requests, clientFilter]
    );

    return (
        <>
            <div className="page__head">
                <h1 className="page__title">{t('requests.title')}</h1>
                <p className="page__hint">{t('requests.hint')}</p>
            </div>

            {!data && error && (
                <div className="banner banner--error" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{t('requests.wsError')}</span>
                </div>
            )}

            {data && !connected && (
                <div className="banner banner--warn" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{t('requests.wsReconnecting')}</span>
                </div>
            )}

            {!data && !error && (
                <div className="page__state">{t('common.loading')}</div>
            )}

            {data && (
                <div className="requests">
                    <Card title={`${t('requests.clientsTitle')} (${clients.length})`}>
                        {clients.length === 0 ? (
                            <p className="req-empty">{t('requests.clientsNone')}</p>
                        ) : (
                            <ul className="req-clients">
                                {clients.map((c) => {
                                    const label = c.name || c.userAgent || c.ip || t('requests.clientUnknown');
                                    const active = clientFilter === c.key;
                                    return (
                                        <li key={c.key}>
                                            <button
                                                type="button"
                                                className={`req-client${active ? ' is-active' : ''}`}
                                                aria-pressed={active}
                                                title={c.userAgent || undefined}
                                                onClick={() => setClientFilter(active ? 'all' : c.key)}
                                            >
                                                <span className="req-client__info">
                                                    <span className="req-client__name">
                                                        <span className="req-client__label">{label}</span>
                                                        {c.version ? <em className="req-client__version">v{String(c.version).replace(/^v/i, '')}</em> : null}
                                                    </span>
                                                    <span className="req-client__meta">
                                                        {c.ip ? <span>{c.ip}</span> : null}
                                                        <span title={formatTime(c.lastAt)}>{formatClock(c.lastAt)}</span>
                                                    </span>
                                                </span>
                                                <Badge variant="info" title={t('requests.requestsCount', { n: c.requests })}>
                                                    {c.requests}
                                                </Badge>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </Card>

                    <Card
                        title={`${t('requests.feedTitle')} (${visible.length})`}
                        actions={
                            <>
                                <Select
                                    value={clientFilter}
                                    onChange={(e) => setClientFilter(e.target.value)}
                                    aria-label={t('requests.clientFilter')}
                                >
                                    <option value="all">{t('requests.allClients')}</option>
                                    {clients.map((c) => (
                                        <option key={c.key} value={c.key}>
                                            {c.name || c.userAgent || c.ip || c.key}
                                        </option>
                                    ))}
                                </Select>
                                <Badge variant={connected ? 'success' : 'warn'}>
                                    {connected ? t('requests.connected') : t('requests.disconnected')}
                                </Badge>
                            </>
                        }
                    >
                        {visible.length === 0 ? (
                            <p className="req-empty">{t('requests.feedEmpty')}</p>
                        ) : (
                            <ul className="req-feed">
                                {visible.map((r) => (
                                    <FeedEntry key={r.id} entry={r} client={clientByKey.get(r.clientKey)} />
                                ))}
                            </ul>
                        )}
                    </Card>
                </div>
            )}
        </>
    );
}