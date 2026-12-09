/**
 * Select: native dropdown list with uniform styling.
 *
 * @param {object} props
 * @param {string} [props.className] - additional class
 * @param {import('react').ReactNode} props.children - option elements
 */
export default function Select({ className = '', children, ...rest }) {
    return (
        <select className={`select ${className}`.trim()} {...rest}>
            {children}
        </select>
    );
}