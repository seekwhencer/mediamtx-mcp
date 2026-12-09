import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, NavLink, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Lock } from 'lucide-react';
import { getSettings, patchSettings } from '../api/client.js';
import Card from '../components/ui/Card.jsx';
import Button from '../components/ui/Button.jsx';
import Badge from '../components/ui/Badge.jsx';

/**
 * Field definitions: `group` determines the settings tab, `type` the rendering.
 * Env locks come at runtime from `settings.envLocked` (group → key → ENV name).
 */
const FIELDS = [
    { group: 'server', key: 'serverPort', type: 'number', labelKey: 'settings.serverPort', min: 1, max: 65535, step: 1 },
    { group: 'server', key: 'verbose', type: 'boolean', labelKey: 'settings.verbose' },
    { group: 'mediamtx', key: 'mediamtxBaseUrl', type: 'text', labelKey: 'settings.mediamtxBaseUrl' },
    { group: 'mediamtx', key: 'mediamtxMetricsUrl', type: 'text', labelKey: 'settings.mediamtxMetricsUrl' },
    { group: 'mediamtx', key: 'mediamtxPlaybackUrl', type: 'text', labelKey: 'settings.mediamtxPlaybackUrl' },
    { group: 'mediamtx', key: 'mediamtxAuthToken', type: 'token', labelKey: 'settings.mediamtxAuthToken', hintKey: 'settings.tokenHint' },
    { group: 'mediamtx', key: 'mediamtxApiVersion', type: 'text', labelKey: 'settings.mediamtxApiVersion' },
    { group: 'mediamtx', key: 'mediamtxBridgeTimeout', type: 'number', labelKey: 'settings.mediamtxBridgeTimeout', min: 1000, step: 1000 },
    { group: 'mediamtx', key: 'mediamtxConfigPath', type: 'text', labelKey: 'settings.mediamtxConfigPath' },
    { group: 'mediamtx', key: 'mediamtxLogPath', type: 'text', labelKey: 'settings.mediamtxLogPath' },
    { group: 'mcp', key: 'mcpEnabled', type: 'boolean', labelKey: 'settings.mcpEnabled' },
    { group: 'mcp', key: 'mcpPath', type: 'text', labelKey: 'settings.mcpPath' },
    { group: 'mcp', key: 'mcpAllowedHosts', type: 'hosts', labelKey: 'settings.mcpAllowedHosts' },
    { group: 'mcp', key: 'mcpInstructions', type: 'textarea', labelKey: 'settings.mcpInstructions' },
    { group: 'mcp', key: 'mcpToolOverrides', type: 'json', labelKey: 'settings.mcpToolOverrides', hintKey: 'settings.mcpToolOverridesHint' },
    { group: 'mcp', key: 'mcpPromptOverrides', type: 'json', labelKey: 'settings.mcpPromptOverrides', hintKey: 'settings.mcpPromptOverridesHint' }
];

const GROUPS = [
    { id: 'server', labelKey: 'settings.groupServer' },
    { id: 'mediamtx', labelKey: 'settings.groupMediamtx' },
    { id: 'mcp', labelKey: 'settings.groupMcp' }
];

/** Split a comma-separated string into an array (discard empty entries). */
function parseHosts(value) {
    return String(value ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

/** Shallow array equality (for the hosts diff). */
function arraysEqual(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => v === b[i]);
}

/**
 * Parses a JSON-field draft: empty input → `{}` (clear), otherwise it must be
 * a JSON object (arrays and non-objects are rejected).
 * @param {unknown} text
 * @returns {{ ok: true, value: object } | { ok: false }}
 */
function parseJsonObject(text) {
    const raw = String(text ?? '').trim();
    if (raw === '') return { ok: true, value: {} };
    try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false };
        return { ok: true, value: parsed };
    } catch {
        return { ok: false };
    }
}

/**
 * Single settings field with label, env-lock badge, restart badge and
 * type-specific input.
 *
 * @param {object} props
 * @param {object} props.field - Field definition (see FIELDS)
 * @param {unknown} props.value - Value in the draft
 * @param {(v: unknown) => void} props.onChange - Value callback
 * @param {string} [props.locked] - ENV name if the field is locked via env
 * @param {boolean} [props.invalid] - True if the draft value fails client validation
 * @param {boolean} [props.restartRequired] - True if a change needs a restart
 */
function Field({ field, value, onChange, locked, invalid = false, restartRequired = false }) {
    const { t } = useTranslation();
    const isLocked = Boolean(locked);
    const inputId = `settings-${field.key}`;

    const label = (
        <label className="settings__label" htmlFor={inputId}>
            {t(field.labelKey)}
            {isLocked && (
                <span
                    className="settings__lock"
                    tabIndex={0}
                    role="img"
                    aria-label={t('settings.envLocked', { env: locked })}
                    title={t('settings.envLocked', { env: locked })}
                >
                    <Lock size={12} aria-hidden="true" />
                </span>
            )}
            {restartRequired && (
                <Badge variant="warn" title={t('settings.restartRequiredHint')}>
                    {t('settings.restartRequired')}
                </Badge>
            )}
        </label>
    );

    const hint = field.hintKey ? <span className="settings__hint">{t(field.hintKey)}</span> : null;

    if (field.type === 'boolean') {
        return (
            <div className="settings__field settings__field--check">
                <label className="settings__check">
                    <input
                        type="checkbox"
                        id={inputId}
                        name={field.key}
                        checked={Boolean(value)}
                        disabled={isLocked}
                        onChange={(e) => onChange(e.target.checked)}
                    />
                    {label}
                </label>
                {hint}
            </div>
        );
    }

    if (field.type === 'textarea' || field.type === 'json') {
        const isJson = field.type === 'json';
        return (
            <div className="settings__field settings__field--full">
                {label}
                <textarea
                    id={inputId}
                    name={field.key}
                    rows={isJson ? 6 : 4}
                    className={isJson ? 'settings__json' : undefined}
                    spellCheck={isJson ? false : undefined}
                    aria-invalid={invalid || undefined}
                    value={typeof value === 'string' ? value : ''}
                    disabled={isLocked}
                    onChange={(e) => onChange(e.target.value)}
                />
                {invalid && (
                    <span className="settings__error" role="alert">
                        {t('settings.jsonError')}
                    </span>
                )}
                {hint}
            </div>
        );
    }

    // token is rendered as a text field with a masked value (see tokenHint).
    const inputType = field.type === 'number' ? 'number' : 'text';
    return (
        <div className="settings__field">
            {label}
            <input
                id={inputId}
                name={field.key}
                type={inputType}
                min={field.min}
                max={field.max}
                step={field.step}
                autoComplete="off"
                disabled={isLocked}
                value={value === null || value === undefined ? '' : String(value)}
                onChange={(e) => {
                    const raw = e.target.value;
                    if (field.type === 'number') onChange(raw === '' ? '' : Number(raw));
                    else onChange(raw);
                }}
            />
            {hint}
        </div>
    );
}

/**
 * SettingsPage: tabbed settings form. The URL param `/settings/:tab` selects
 * the active tab (server, mediamtx, mcp); a missing or invalid tab redirects
 * to `/settings/server`. Only the active group's fields are shown, but the
 * draft covers all groups, so Save → PATCH /api/settings still patches the
 * whole configuration. Includes env-lock badges, token-masking hint, a
 * preventive restart badge (from `restartKeys`), client-side JSON validation
 * for the override fields and display of `applied`/`restartRequired`.
 */
export default function SettingsPage() {
    const { t } = useTranslation();
    const { tab } = useParams();
    const activeGroup = GROUPS.find((group) => group.id === tab);
    const [settings, setSettings] = useState(null);
    const [draft, setDraft] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const [result, setResult] = useState(null);

    const load = useCallback(async () => {
        try {
            const data = await getSettings();
            setSettings(data);
            // Build the draft from the server values (hosts as comma string,
            // JSON overrides pretty-printed as text).
            const next = {};
            for (const field of FIELDS) {
                if (field.type === 'hosts') {
                    next[field.key] = Array.isArray(data?.[field.key]) ? data[field.key].join(', ') : '';
                } else if (field.type === 'json') {
                    next[field.key] = JSON.stringify(data?.[field.key] ?? {}, null, 2);
                } else {
                    next[field.key] = data?.[field.key];
                }
            }
            setDraft(next);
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

    /**
     * Build the patch from diffs between draft and original (only changed
     * fields). JSON fields are parsed here; invalid ones are collected in
     * `invalidJson` and block the save.
     */
    const { patch, invalidJson } = useMemo(() => {
        if (!settings || !draft) return { patch: {}, invalidJson: [] };
        const out = {};
        const invalid = [];
        for (const field of FIELDS) {
            const next = draft[field.key];
            const prev = settings[field.key];
            if (field.type === 'hosts') {
                const hosts = parseHosts(next);
                if (!arraysEqual(hosts, prev)) out[field.key] = hosts;
            } else if (field.type === 'json') {
                const parsed = parseJsonObject(next);
                if (!parsed.ok) {
                    invalid.push(field.key);
                } else if (JSON.stringify(parsed.value) !== JSON.stringify(prev ?? {})) {
                    out[field.key] = parsed.value;
                }
            } else if (field.type === 'token') {
                // Masked value (contains '•') is never sent —
                // the real token only comes from the env, never from the form.
                if (typeof next === 'string' && !next.includes('•') && next !== prev) out[field.key] = next;
            } else if (next !== prev) {
                out[field.key] = next;
            }
        }
        return { patch: out, invalidJson: invalid };
    }, [settings, draft]);

    const dirty = Object.keys(patch).length > 0;

    const save = async () => {
        if (!dirty || saving) return;
        setSaving(true);
        setError(null);
        setResult(null);
        try {
            const res = await patchSettings(patch);
            setResult(res);
            await load(); // Reload views (mask/locks/current values)
        } catch (err) {
            setError(err);
        } finally {
            setSaving(false);
        }
    };

    if (!activeGroup) {
        return <Navigate to="/settings/server" replace />;
    }

    if (loading && !settings) {
        return (
            <>
                <div className="page__head">
                    <h1 className="page__title">{t('settings.title')}</h1>
                </div>
                <div className="page__state">{t('common.loading')}</div>
            </>
        );
    }

    if (error && !settings) {
        return (
            <>
                <div className="page__head">
                    <h1 className="page__title">{t('settings.title')}</h1>
                </div>
                <div className="banner banner--error" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{t('common.loadError')} {error.message}</span>
                    <Button onClick={load}>{t('common.retry')}</Button>
                </div>
            </>
        );
    }

    return (
        <>
            <div className="page__head">
                <h1 className="page__title">{t('settings.title')}</h1>
                <p className="page__hint">{t('settings.hint')}</p>
            </div>

            {result && (
                <div className="banner banner--success" role="status">
                    <span>{t('settings.saved')}</span>
                    {Array.isArray(result.applied) && result.applied.length > 0 && (
                        <Badge variant="info">
                            {t('settings.applied')}: {result.applied.join(', ')}
                        </Badge>
                    )}
                    {Array.isArray(result.restartRequired) && result.restartRequired.length > 0 && (
                        <Badge variant="warn">
                            {t('settings.restartRequired')}: {result.restartRequired.join(', ')}
                        </Badge>
                    )}
                </div>
            )}

            {error && settings && (
                <div className="banner banner--error" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{t('settings.saveError')}: {error.message}</span>
                </div>
            )}

            {invalidJson.length > 0 && (
                <div className="banner banner--error" role="alert">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{t('settings.jsonInvalid', { keys: invalidJson.join(', ') })}</span>
                </div>
            )}

            <div className="settings">
                <div className="settings__tabs" role="tablist">
                    {GROUPS.map((group) => (
                        <NavLink
                            key={group.id}
                            to={`/settings/${group.id}`}
                            role="tab"
                            aria-selected={tab === group.id}
                            className={({ isActive }) => `settings__tab${isActive ? ' settings__tab--active' : ''}`}
                        >
                            {t(group.labelKey)}
                        </NavLink>
                    ))}
                </div>

                <Card title={t(activeGroup.labelKey)}>
                    <div className="settings__grid">
                        {FIELDS.filter((f) => f.group === activeGroup.id).map((field) => (
                            <Field
                                key={field.key}
                                field={field}
                                value={draft?.[field.key]}
                                onChange={(v) => setDraft((prev) => ({ ...prev, [field.key]: v }))}
                                locked={settings?.envLocked?.[activeGroup.id]?.[field.key]}
                                invalid={invalidJson.includes(field.key)}
                                restartRequired={Boolean(settings?.restartKeys?.includes(field.key))}
                            />
                        ))}
                    </div>
                </Card>

                <Card>
                    <div className="settings__field settings__field--full">
                        <span className="settings__label">{t('settings.configPath')}</span>
                        <input type="text" value={settings?.configPath ?? ''} disabled readOnly />
                    </div>
                    <div className="settings__footer">
                        <Button variant="primary" onClick={save} disabled={!dirty || saving || invalidJson.length > 0}>
                            {saving ? t('common.saving') : t('common.save')}
                        </Button>
                    </div>
                </Card>
            </div>
        </>
    );
}