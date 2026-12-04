import { sessionIdentity } from '../../api/memoryStore.js';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Sun, Moon, Search, Menu, KeyRound, MessageCircle, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import NotificationBell from './NotificationBell';
import { useTheme } from '../useTheme';
import { getCurrentChatActorKey, getUnreadChatCount } from '../pages/chat/chatStore';
import './Header.scss';

const searchText = (value) => value.trim().toLowerCase().replace(/['’‘ʻʼ]/g, '');

function NavigationSearch({ sections }) {
  const navigate = useNavigate();
  const input = useRef(null);
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const term = searchText(query);
  const results = term ? sections.flatMap(({ items }) => items)
    .filter(({ label }) => searchText(label).includes(term)) : [];

  const close = (restoreFocus = false) => {
    setOpen(false);
    setQuery('');
    if (!restoreFocus) return;
    if (trigger.current?.getClientRects().length) trigger.current.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  return (
    <div className="admin-header__search" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) close();
    }}>
      <button
        ref={trigger}
        type="button"
        className="icon-btn admin-header__search-toggle"
        aria-label="Bo‘limlarni qidirish"
        aria-expanded={open}
        onClick={() => {
          flushSync(() => setOpen(true));
          input.current?.focus();
        }}
      ><Search size={18} /></button>
      <form
        className={`admin-header__search-form${open ? ' is-open' : ''}`}
        role="search"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            close(true);
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!results.length) return;
          navigate(results[0].href);
          close();
        }}
      >
        <Search size={18} className="admin-header__search-icon" aria-hidden="true" />
        <input
          ref={input}
          type="search"
          placeholder="Bo‘limni qidiring"
          className="search-input"
          aria-label="Bo‘limlarni qidirish"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setOpen(true);
            setQuery(event.target.value);
          }}
        />
        <button type="button" className="icon-btn admin-header__search-close" aria-label="Qidiruvni yopish" onClick={() => close(true)}><X size={18} /></button>
        {open && term && (results.length ? (
          <ul className="admin-header__search-results">
            {results.map(({ href, label, icon: Icon }) => (
              <li key={href}><Link to={href} onClick={() => close()}><Icon size={17} aria-hidden="true" />{label}</Link></li>
            ))}
          </ul>
        ) : <p className="admin-header__search-results" role="status">Bo‘lim topilmadi.</p>)}
      </form>
    </div>
  );
}

const Header = ({ sections, onMenuClick = () => {}, userName = 'Administrator', roleName = 'Admin' }) => {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const role = sessionIdentity.getItem('educontrol_role');
  const chatPath = role === 'teacher' ? '/teacher/chat' : role === 'reception' ? '/reception/chat' : '/admin/chat';
  const [unreadChat, setUnreadChat] = useState(() => getUnreadChatCount(getCurrentChatActorKey()));

  useEffect(() => {
    const refresh = () => setUnreadChat(getUnreadChatCount(getCurrentChatActorKey()));
    refresh();
    window.addEventListener('educontrol:collection', refresh);
    window.addEventListener('edu-chat-update', refresh);
    const timer = window.setInterval(refresh, 1800);
    return () => { window.removeEventListener('educontrol:collection', refresh); window.removeEventListener('edu-chat-update', refresh); window.clearInterval(timer); };
  }, []);

  return (
    <header className="admin-header">
      <button
        type="button"
        className="icon-btn admin-header__menu"
        onClick={onMenuClick}
        aria-label="Menyuni ochish"
      >
        <Menu size={20} />
      </button>

      <NavigationSearch sections={sections} />

      <div className="admin-header__actions">
        <NotificationBell />
        <Link to={chatPath} className="icon-btn admin-header__chat-link" aria-label={unreadChat ? `Chat, ${unreadChat} ta o‘qilmagan xabar` : 'Chat'} title="Chat"><MessageCircle size={18} />{unreadChat > 0 && <span className="admin-header__chat-badge">{unreadChat > 99 ? '99+' : unreadChat}</span>}</Link>
        <Link to="/account/security" className="icon-btn" aria-label="Parol sozlamalari" title="Parolni o‘zgartirish"><KeyRound size={18} /></Link>
        <button
          type="button"
          className="icon-btn"
          onClick={toggleTheme}
          aria-label={isDark ? 'Yorug‘ mavzuga o‘tish' : 'Qorong‘i mavzuga o‘tish'}
          title={isDark ? 'Yorug‘ mavzu' : 'Qorong‘i mavzu'}
        >
          {isDark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <div className="user-info">
          <span className="user-info__avatar" aria-hidden="true">{userName?.trim()?.[0]?.toUpperCase() || 'U'}</span>
          <span className="user-info__text">
            <span className="user-info__name">{userName}</span>
            <span className="user-info__role">{roleName}</span>
          </span>
        </div>
      </div>
    </header>
  );
};

export default Header;
