/**
 * Badge: compact status hint.
 *
 * @param {object} props
 * @param {'success'|'warn'|'error'|'info'|'muted'} [props.variant='muted'] - Color variant
 * @param {string} [props.title] - Tooltip
 * @param {import('react').ReactNode} props.children - Content
 */
export default function Badge({ variant = 'muted', title, children }) {
    return (
        <span className={`badge badge--${variant}`} title={title}>
            {children}
        </span>
    );
}