import { sessionIdentity } from '../api/memoryStore.js';
import { useRef, useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  KeyRound,
  ShieldCheck,
  Eye,
  EyeOff,
  LockKeyhole,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Check,
  X,
  LayoutDashboard,
  Users,
  GraduationCap,
  Calendar,
  CreditCard,
  Settings,
  Bell,
  Search,
} from 'lucide-react';
import Card from '../admin/components/Card';
import { apiRequest } from '../api/backend';
import { loadSettings } from '../admin/pages/settings/settingsStore';
import './AccountSecurity.scss';

export default function AccountSecurity() {
  const navigate = useNavigate();
  const userId = sessionIdentity.getItem('educontrol_user_id');
  const login = sessionIdentity.getItem('educontrol_username') || 'admin';
  const role = sessionIdentity.getItem('educontrol_role') || 'admin';
  const passwordMinimum = Number(loadSettings()?.security?.passwordMinLength) || 8;

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);

  const back = useCallback(() => {
    navigate(
      role === 'teacher' ? '/teacher' : role === 'reception' ? '/reception' : '/admin'
    );
  }, [navigate, role]);

  // Klaviaturada Escape bosilsa ham orqaga qaytish
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') back();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [back]);

  const isMinLength = next.length >= passwordMinimum;
  const isMatching = next && confirm ? next === confirm : null;

  const submit = async (event) => {
    event.preventDefault();
    if (submitting.current) return;
    setError('');
    setSaved(false);

    if (!userId) {
      return setError('Bu hisob xodimlar ro‘yxatiga ulanmagan. Administrator foydalanuvchi hisobini sozlashi kerak.');
    }
    if ([...next].length < passwordMinimum) {
      return setError(`Yangi parol kamida ${passwordMinimum} ta belgidan iborat bo‘lsin.`);
    }
    if (next.length > 256) {
      return setError('Parol 256 belgidan oshmasligi kerak.');
    }
    if (next !== confirm) {
      return setError('Yangi parollar bir-biriga mos kelmadi.');
    }

    submitting.current = true;
    setSaving(true);
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      setCurrent('');
      setNext('');
      setConfirm('');
      setSaved(true);
    } catch (changeError) {
      setError(changeError.message);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="account-security-viewport">
      {/* Orqa fonda juda xira ko'rinib turadigan real CRM dasturi interfeysi */}
      <div className="account-security-crm-bg" aria-hidden="true">
        <aside className="crm-bg-sidebar">
          <div className="crm-bg-brand">
            <span className="crm-bg-logo" />
            <div>
              <b>EduControl</b>
              <small>O‘quv Markazi CRM</small>
            </div>
          </div>
          <div className="crm-bg-nav">
            <div className="crm-bg-nav-item is-active"><LayoutDashboard size={16} /> Boshqaruv paneli</div>
            <div className="crm-bg-nav-item"><GraduationCap size={16} /> O‘quvchilar</div>
            <div className="crm-bg-nav-item"><Users size={16} /> O‘qituvchilar</div>
            <div className="crm-bg-nav-item"><Calendar size={16} /> Dars jadvali</div>
            <div className="crm-bg-nav-item"><CreditCard size={16} /> To‘lovlar & Moliya</div>
            <div className="crm-bg-nav-item"><Settings size={16} /> Sozlamalar</div>
          </div>
        </aside>
        <div className="crm-bg-main">
          <header className="crm-bg-header">
            <div className="crm-bg-search"><Search size={15} /> Qidiruv...</div>
            <div className="crm-bg-actions">
              <span className="crm-bg-icon-btn"><Bell size={16} /></span>
              <div className="crm-bg-user">
                <span className="crm-bg-avatar">A</span>
                <span>Admin</span>
              </div>
            </div>
          </header>
          <div className="crm-bg-content">
            <div className="crm-bg-title-row">
              <div className="crm-bg-title-line" />
              <div className="crm-bg-badge-line" />
            </div>
            <div className="crm-bg-stats-grid">
              <div className="crm-bg-stat-box" />
              <div className="crm-bg-stat-box" />
              <div className="crm-bg-stat-box" />
              <div className="crm-bg-stat-box" />
            </div>
            <div className="crm-bg-chart-box" />
            <div className="crm-bg-table-box" />
          </div>
        </div>
      </div>

      {/* Qoraytirilgan xira blur overlay qatlami */}
      <div className="account-security-overlay" onClick={back} />

      {/* Markazda joylashgan asosiy dialog oyna */}
      <main className="account-security-dialog" role="dialog" aria-modal="true" aria-labelledby="security-dialog-title">
        <header className="account-security__head">
          <div className="account-security__head-info">
            <h1 id="security-dialog-title">Hisob xavfsizligi</h1>
            <p>
              <span className="account-security__badge">{login}</span>
              {role && <span className="account-security__role">({role})</span>}
              <span>· login va parol sozlamalari</span>
            </p>
          </div>
          <button type="button" className="btn btn--secondary account-security__back" onClick={back} title="Orqaga qaytish (Esc)">
            <ArrowLeft size={16} />
            <span>Orqaga</span>
          </button>
        </header>

        <Card
          title="Parolni o‘zgartirish"
          subtitle={`Yangi parol kamida ${passwordMinimum} ta belgidan iborat bo‘lishi lozim.`}
        >
          <form className="account-security__form" onSubmit={submit}>
            {/* Joriy parol */}
            <div className="account-security__field">
              <label htmlFor="current-password">Joriy parol</label>
              <div className="account-security__input-wrap">
                <LockKeyhole size={17} className="account-security__leading-icon" aria-hidden="true" />
                <input
                  id="current-password"
                  className="input"
                  type={showCurrent ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Hozirgi parolingizni kiriting"
                  value={current}
                  onChange={(e) => {
                    setCurrent(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                <button
                  type="button"
                  className="account-security__toggle-btn"
                  onClick={() => setShowCurrent((prev) => !prev)}
                  title={showCurrent ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                  aria-label={showCurrent ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                >
                  {showCurrent ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            {/* Yangi parol */}
            <div className="account-security__field">
              <label htmlFor="next-password">Yangi parol</label>
              <div className="account-security__input-wrap">
                <KeyRound size={17} className="account-security__leading-icon" aria-hidden="true" />
                <input
                  id="next-password"
                  className="input"
                  type={showNext ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={`Kamida ${passwordMinimum} ta belgi`}
                  value={next}
                  onChange={(e) => {
                    setNext(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                <button
                  type="button"
                  className="account-security__toggle-btn"
                  onClick={() => setShowNext((prev) => !prev)}
                  title={showNext ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                  aria-label={showNext ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                >
                  {showNext ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            {/* Yangi parolni tasdiqlash */}
            <div className="account-security__field">
              <label htmlFor="confirm-password">Yangi parolni tasdiqlang</label>
              <div className="account-security__input-wrap">
                <KeyRound size={17} className="account-security__leading-icon" aria-hidden="true" />
                <input
                  id="confirm-password"
                  className="input"
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Yangi parolni qayta kiriting"
                  value={confirm}
                  onChange={(e) => {
                    setConfirm(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                <button
                  type="button"
                  className="account-security__toggle-btn"
                  onClick={() => setShowConfirm((prev) => !prev)}
                  title={showConfirm ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                  aria-label={showConfirm ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                >
                  {showConfirm ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            {/* Qulay vizual qoidalar */}
            {next.length > 0 && (
              <div className="account-security__rules">
                <span className={`account-security__rule ${isMinLength ? 'is-valid' : ''}`}>
                  {isMinLength ? <Check size={13} /> : <X size={13} />}
                  Kamida {passwordMinimum} ta belgi
                </span>
                {confirm.length > 0 && (
                  <span className={`account-security__rule ${isMatching ? 'is-valid' : ''}`}>
                    {isMatching ? <Check size={13} /> : <X size={13} />}
                    {isMatching ? 'Parollar mos keldi' : 'Parollar mos emas'}
                  </span>
                )}
              </div>
            )}

            {/* Xatolik xabari */}
            {error && (
              <div className="account-security__alert account-security__alert--error" role="alert">
                <AlertCircle size={17} className="account-security__alert-icon" />
                <span>{error}</span>
              </div>
            )}

            {/* Muvaffaqiyat xabari */}
            {saved && (
              <div className="account-security__alert account-security__alert--success" role="status">
                <CheckCircle2 size={17} className="account-security__alert-icon" />
                <span>Parolingiz muvaffaqiyatli yangilandi!</span>
              </div>
            )}

            <div className="account-security__actions">
              <button type="submit" className="btn btn--primary" disabled={saving}>
                {saving ? <Loader2 size={16} className="spin-icon" /> : <KeyRound size={16} />}
                <span>{saving ? 'Saqlanmoqda…' : 'Parolni saqlash'}</span>
              </button>
            </div>
          </form>
        </Card>

        <div className="account-security__footer-hint">
          <ShieldCheck size={16} />
          <span>Parol xavfsiz Scrypt algoritmi orqali shifrlanadi va himoyalangan.</span>
        </div>
      </main>
    </div>
  );
}
