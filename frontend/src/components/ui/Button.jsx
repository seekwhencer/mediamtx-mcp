/**
 * Button: minimal click button.
 *
 * @param {object} props
 * @param {'primary'|'secondary'|'ghost'} [props.variant='secondary'] - Style variant
 * @param {string} [props.type='button'] - Button type ('submit' for forms)
 * @param {string} [props.className] - additional class
 * @param {import('react').ReactNode} props.children - Content
 */
export default function Button({ variant = 'secondary', type = 'button', className = '', children, ...rest }) {
    return (
        <button type={type} className={`btn btn--${variant} ${className}`.trim()} {...rest}>
            {children}
        </button>
    );
}