/**
 * Status report builder for the prompt `stream_status_report` (Phase 5):
 * gathers MediaMTX info + metrics (+ optional single path) and
 * formulates a German status report. Each section fails
 * in isolation — an unreachable upstream lets the rest run.
 */

/**
 * Makes bytes/s readable (kB/s / MB/s).
 * @param {number} bps
 * @returns {string}
 */
function formatRate(bps) {
    const n = Number(bps) || 0;
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB/s`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)} kB/s`;
    return `${Math.round(n)} B/s`;
}

/**
 * Builds the status report as text.
 * @param {{ mediaMTXService?: object|null, metricsService?: object|null }} services
 * @param {string} [path] - optional single path (e.g. 'cam1')
 * @returns {Promise<string>}
 */
async function buildStreamStatusReport(services, path) {
    const { mediaMTXService = null, metricsService = null } = services || {};
    const lines = [];

    lines.push(path
        ? `Statusbericht für den Stream "${path}":`
        : 'Statusbericht für alle aktiven Streams:');
    lines.push('');

    // ---------- MediaMTX instance ----------
    if (!mediaMTXService) {
        lines.push('MediaMTX-Instanz: nicht verfügbar (Service fehlt).');
    } else {
        try {
            const { status, data } = await mediaMTXService.info();
            if (status >= 200 && status < 300 && data) {
                lines.push(`MediaMTX-Instanz: ${data.version ?? 'Unbekannte Version'}`);
            } else {
                lines.push(`MediaMTX-Instanz: nicht verfügbar (HTTP ${status}).`);
            }
        } catch (err) {
            lines.push(`MediaMTX-Instanz: nicht verfügbar (${err.code || 'internal_error'}).`);
        }
    }

    // ---------- Metrics ----------
    if (!metricsService) {
        lines.push('Metriken: nicht verfügbar (Service fehlt).');
    } else {
        try {
            const snapshot = await metricsService.fetchSnapshot();
            const totals = snapshot.totals || {};
            const total = Array.isArray(snapshot.paths) ? snapshot.paths.length : 0;
            lines.push(`Pfade online: ${totals.pathsOnline ?? 0} von ${total}`);
            lines.push(`Reader: ${totals.readers ?? 0}`);
            lines.push(`Throughput: ${formatRate(totals.throughputInBps)} rein / ${formatRate(totals.throughputOutBps)} raus`);
        } catch (err) {
            lines.push(`Metriken: nicht verfügbar (${err.code || 'internal_error'}).`);
        }
    }

    // ---------- Optional: single path ----------
    if (path) {
        lines.push('');
        lines.push(`Stream "${path}":`);
        if (!mediaMTXService) {
            lines.push('- nicht verfügbar (Service fehlt).');
        } else {
            try {
                const { status, data } = await mediaMTXService.request('GET', `/paths/get/${encodeURIComponent(path)}`);
                if (status >= 200 && status < 300 && data) {
                    lines.push(`- Zustand: ${data.state ?? 'unbekannt'}`);
                    lines.push(`- Reader: ${data.readers ?? 0}`);
                    if (data.ready !== undefined) lines.push(`- bereit: ${data.ready ? 'ja' : 'nein'}`);
                } else if (status === 404) {
                    lines.push('- nicht gefunden.');
                } else {
                    lines.push(`- nicht verfügbar (HTTP ${status}).`);
                }
            } catch (err) {
                lines.push(`- nicht verfügbar (${err.code || 'internal_error'}).`);
            }
        }
    }

    return lines.join('\n');
}

export { buildStreamStatusReport, formatRate };