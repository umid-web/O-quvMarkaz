import { sessionIdentity } from '../../api/memoryStore.js';
import { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Header from '../components/Header';
import { getNavigationSections, navItems } from '../navigation';
import { loadRoles } from '../pages/users-roles/usersStore';
import { useNotifications } from '../activity/notificationStore';
import { syncSystemAlerts } from '../activity/systemAlerts';
import './AdminLayout.scss';
import AsyncState from '../components/ui/AsyncState';

const APP_NAME = 'EduControl Pro';
const ROLE_NAMES = { owner: 'Super admin', teacher: 'Ustoz' };

const AdminLayout = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const { unread } = useNotifications();
  const roleId = sessionIdentity.getItem('educontrol_role');
  const basePath = pathname.startsWith('/teacher') ? '/teacher' : '/admin';
  const sections = getNavigationSections(loadRoles().find((role) => role.id === roleId), basePath);
  const roleName = Object.hasOwn(ROLE_NAMES, roleId) ? ROLE_NAMES[roleId] : 'Administrator';
  const username = sessionIdentity.getItem('educontrol_username') || roleName;

  // Tizim eslatmalari (qarzdorlik, davomat, tug‘ilgan kun) — ilova ochilganda, kuniga bir martadan
  useEffect(() => {
    syncSystemAlerts();
  }, []);

  // Sahifa sarlavhasini joriy marshrutga moslab yangilaydi; o‘qilmaganlar soni — "(3)" ko‘rinishida
  useEffect(() => {
    const segment = pathname.replace(/^\/(admin|teacher)\/?/, '').split('/')[0];
    const navPath = segment === 'dashboard' ? '' : segment === 'activity-log' ? 'activity' : segment;
    const current = navItems.find((item) => item.path === navPath);
    const title = current ? `${current.label} · ${APP_NAME}` : APP_NAME;
    document.title = unread > 0 ? `(${unread}) ${title}` : title;
  }, [pathname, unread]);

  return (
    <div className="admin-container">
      <a className="skip-link" href="#page-content">Asosiy kontentga o‘tish</a>
      <Sidebar sections={sections} open={menuOpen} onClose={() => setMenuOpen(false)} />
      <div className="main-content">
        <Header sections={sections} onMenuClick={() => setMenuOpen(true)} userName={username} roleName={roleName} />
        <main id="page-content" className="page" tabIndex={-1}>
          <Suspense fallback={<AsyncState title="Sahifa yuklanmoqda" />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
};

export default AdminLayout;
