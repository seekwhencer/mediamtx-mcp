import Sidebar from './Sidebar.jsx';
import TopBar from './TopBar.jsx';

/**
 * App layout: sidebar on the left, TopBar on top, page content below.
 *
 * @param {object} props
 * @param {import('react').ReactNode} props.children - Page content (Routes)
 */
export default function Layout({ children }) {
    return (
        <div className="layout">
            <Sidebar />
            <div className="layout__main">
                <TopBar />
                <main className="layout__content">{children}</main>
            </div>
        </div>
    );
}