import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { useDashboardStream } from '../hooks/useDashboardStream.js';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';

/**
 * Formats bit/s into a readable value (1000-based).
 * @param {number} value
 * @returns {string}
 */
function formatBps(value) {
    if (!Number.isFinite(value)) return '—';
    const units = ['bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s'];
    let v = value;
    let i = 0;
    while (v >= 1000 && i < units.length - 1) {
        v /= 1000;
        i++;
    }
    const digits = v < 10 && i > 0 ? 1 : 0;
    return `${v.toLocaleString(undefined, { maximumFractionDigits: digits })} ${units[i]}`;
}

/**
 * Formats an ISO timestamp locally (readable), '—' if invalid/empty.
 * @param {string} [iso]
 * @returns {string}
 */
function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

/** A label/value row inside a status card. */
function StatRow({ label, children }) {
    return (
        <div className="stat">
            <span className="stat__label">{label}</span>
            <span className="stat__value">{children}</span>
        </div>
    );
}

/**
 * Dashboard: status cards from the live stream `ws(s)://…/dashboard`
 * (connected clients, version/start time, paths, throughput, MCP counts).
 * The server pushes a snapshot on connect and complete updates on changes
 * — no polling, auto-reconnect in the hook.
 * When `degraded` (upstream_unreachable) an info banner is shown.
 */
export default function DashboardPage() {
    const { t } = useTranslation();
    const { data: status, connected, error } = useDashboardStream();

    // Connected MCP clients (sorted newest-first by the server).
    const mcpSessions = status?.mcp?.sessions ?? [];

    return (
        <>
            <div className="page__head">
                <h1 className="page__title">{t('dashboard.title')}</h1>
                <p className="page__hint">{t('dashboard.hint')}</p>
            </div>

            {!status && error && (
                <div className="banner banner--error" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{t('dashboard.wsError')}</span>
                </div>
            )}

            {status && !connected && (
                <div className="banner banner--warn" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{t('dashboard.wsReconnecting')}</span>
                </div>
            )}

            {status?.degraded && (
                <div className="banner banner--warn" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <div>
                        <strong>{t('dashboard.degradedTitle')}</strong>
                        <span>{t('dashboard.degradedHint', { code: status?.error?.code || 'upstream_unreachable' })}</span>
                    </div>
                </div>
            )}

            {!status && !error && (
                <div className="page__state">{t('common.loading')}</div>
            )}

            {status && (
                <div className="dashboard">
                    <Card
                        className="dashboard__card--full"
                        title={t('dashboard.mcpClientsTitle')}
                        actions={
                            <Badge variant={(status?.mcp?.count ?? 0) > 0 ? 'success' : 'muted'}>
                                {status?.mcp?.count ?? 0}
                            </Badge>
                        }
                    >
                        {mcpSessions.length === 0 ? (
                            <p className="mcp-sessions__empty">{t('dashboard.mcpClientsNone')}</p>
                        ) : (
                            <ul className="mcp-sessions">
                                {mcpSessions.map((s) => (
                                    <li key={s.key} className="mcp-session">
                                        <span className="mcp-session__dot" aria-hidden="true" />
                                        <span className="mcp-session__info">
                                            <span className="mcp-session__name">
                                                {s.name || t('dashboard.mcpClientUnknown')}
                                                {s.version ? <em className="mcp-session__version">v{String(s.version).replace(/^v/i, '')}</em> : null}
                                            </span>
                                            <span className="mcp-session__sub">
                                                {s.host ? `${s.host} · ` : ''}{s.requests} {t('dashboard.mcpRequests')}
                                            </span>
                                        </span>
                                        <span className="mcp-session__since" title={s.firstSeen}>{formatTime(s.firstSeen)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Card>

                    <Card title={t('dashboard.serverTitle')}>
                        <StatRow label={t('dashboard.version')}>{status?.version || '—'}</StatRow>
                        <StatRow label={t('dashboard.started')}>{formatTime(status?.started)}</StatRow>
                    </Card>

                    <Card title={t('dashboard.pathsTitle')}>
                        <StatRow label={t('dashboard.pathsOnline')}>
                            <Badge variant={(status?.paths?.online ?? 0) > 0 ? 'success' : 'muted'}>
                                {status?.paths?.online ?? 0} / {status?.paths?.total ?? 0}
                            </Badge>
                        </StatRow>
                        <StatRow label={t('dashboard.pathsAvailable')}>{status?.paths?.available ?? 0}</StatRow>
                        <StatRow label={t('dashboard.pathsTotal')}>{status?.paths?.total ?? 0}</StatRow>
                    </Card>

                    <Card title={t('dashboard.throughputTitle')}>
                        <StatRow label={t('dashboard.throughputIn')}>{formatBps(status?.metrics?.throughputInBps)}</StatRow>
                        <StatRow label={t('dashboard.throughputOut')}>{formatBps(status?.metrics?.throughputOutBps)}</StatRow>
                        <StatRow label={t('dashboard.readers')}>{status?.metrics?.readers ?? 0}</StatRow>
                    </Card>

                    <Card
                        title={t('dashboard.mcpTitle')}
                        actions={status?.mcp && (
                            <Badge variant={status.mcp.enabled ? 'success' : 'muted'}>
                                {status.mcp.enabled ? t('dashboard.mcpActive') : t('dashboard.mcpInactive')} · {status.mcp.path || '/mcp'}
                            </Badge>
                        )}
                    >
                        <StatRow label={t('dashboard.mcpTools')}>{status?.mcp?.tools ?? 0}</StatRow>
                        <StatRow label={t('dashboard.mcpPrompts')}>{status?.mcp?.prompts ?? 0}</StatRow>
                        <div className="dashboard__actions">
                            <Link className="dashboard__link" to="/tools">{t('dashboard.toolsLink')} →</Link>
                        </div>
                    </Card>
                </div>
            )}
        </>
    );
}