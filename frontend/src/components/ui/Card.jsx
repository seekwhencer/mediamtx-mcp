/**
 * Card: container with an optional header (title + actions).
 *
 * @param {object} props
 * @param {string} [props.title] - Header title
 * @param {import('react').ReactNode} [props.actions] - Header actions on the right
 * @param {string} [props.className] - additional class
 * @param {import('react').ReactNode} props.children - Content
 */
export default function Card({ title, actions, className = '', children }) {
    return (
        <section className={`card ${className}`.trim()}>
            {(title || actions) && (
                <header className="card__header">
                    {title && <h2 className="card__title">{title}</h2>}
                    {actions && <div className="card__actions">{actions}</div>}
                </header>
            )}
            <div className="card__body">{children}</div>
        </section>
    );
}