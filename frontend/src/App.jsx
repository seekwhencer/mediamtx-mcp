import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/layout/Layout.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import ToolsPage from './pages/ToolsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import LogsPage from './pages/LogsPage.jsx';
import RequestsPage from './pages/RequestsPage.jsx';
import AboutPage from './pages/AboutPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

/**
 * App: Layout (TopBar with ThemeToggle + LanguageSwitcher, Sidebar with
 * navItems) plus routes. Unknown paths end up on the NotFoundPage.
 */
export default function App() {
    return (
        <Layout>
            <Routes>
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/tools" element={<ToolsPage />} />
                <Route path="/settings" element={<Navigate to="/settings/server" replace />} />
                <Route path="/settings/:tab" element={<SettingsPage />} />
                <Route path="/logs" element={<LogsPage />} />
                <Route path="/requests" element={<RequestsPage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="*" element={<NotFoundPage />} />
            </Routes>
        </Layout>
    );
}