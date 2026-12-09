import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pause, Play, Search } from 'lucide-react';
import { useLogStream } from '../hooks/useLogStream.js';
import LogViewer from '../components/logs/LogViewer.jsx';
import Badge from '../components/ui/Badge.jsx';
import Button from '../components/ui/Button.jsx';
import Select from '../components/ui/Select.jsx';

/**
 * Level filter: `match` lists the server levels (LogTailService:
 * DBG/INF/WAR/WRN/ERR/FTL); FTL counts as ERR, WRN as WAR.
 */
const LEVEL_FILTERS = [
    { value: 'all', labelKey: 'logs.levelAll', match: null },
    { value: 'err', labelKey: 'logs.levelErr', match: ['ERR', 'FTL'] },
    { value: 'war', labelKey: 'logs.levelWar', match: ['WAR', 'WRN'] },
    { value: 'inf', labelKey: 'logs.levelInf', match: ['INF'] },
    { value: 'dbg', labelKey: 'logs.levelDbg', match: ['DBG'] }
];

/**
 * LogsPage: live log viewer via useLogStream with level filter, search,
 * pause and auto-scroll (auto-scroll in the LogViewer).
 */
export default function LogsPage() {
    const { t } = useTranslation();
    const { lines, connected, error } = useLogStream();
    const [level, setLevel] = useState('all');
    const [query, setQuery] = useState('');
    const [paused, setPaused] = useState(false);

    // Pause freezes the view: while paused, the state from before the pause
    // is kept (the hook keeps receiving in the background).
    const frozenRef = useRef(lines);
    useEffect(() => {
        if (!paused) frozenRef.current = lines;
    }, [lines, paused]);

    const visible = useMemo(() => {
        const base = paused ? frozenRef.current : lines;
        const filter = LEVEL_FILTERS.find((f) => f.value === level);
        let out = base;
        if (filter?.match) out = out.filter((l) => filter.match.includes(l.level));
        const q = query.trim().toLowerCase();
        if (q) out = out.filter((l) => String(l.message || '').toLowerCase().includes(q));
        return out;
    }, [lines, paused, level, query]);

    return (
        <>
            <div className="page__head">
                <h1 className="page__title">{t('logs.title')}</h1>
                <p className="page__hint">{t('logs.hint')}</p>
            </div>

            <div className="logs">
                <div className="logs__toolbar">
                    <Select
                        value={level}
                        onChange={(e) => setLevel(e.target.value)}
                        aria-label={t('logs.levelFilter')}
                    >
                        {LEVEL_FILTERS.map((f) => (
                            <option key={f.value} value={f.value}>
                                {t(f.labelKey)}
                            </option>
                        ))}
                    </Select>

                    <label className="logs__search">
                        <Search size={14} aria-hidden="true" />
                        <input
                            type="search"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder={t('logs.search')}
                            aria-label={t('logs.search')}
                        />
                    </label>

                    <Button onClick={() => setPaused((p) => !p)} title={paused ? t('logs.resume') : t('logs.pause')}>
                        {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
                        {paused ? t('logs.resume') : t('logs.pause')}
                    </Button>

                    <Badge variant={connected ? 'success' : 'warn'}>
                        {connected ? t('logs.connected') : t('logs.disconnected')}
                    </Badge>

                    <span className="logs__count">{t('logs.lineCount', { n: visible.length })}</span>
                </div>

                <LogViewer lines={visible} error={error} />
            </div>
        </>
    );
}