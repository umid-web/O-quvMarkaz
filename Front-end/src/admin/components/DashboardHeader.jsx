import { useState, useRef, useEffect } from 'react';
import { RefreshCw, Download, ChevronDown, Check } from 'lucide-react';
import { sessionIdentity } from '../../api/memoryStore.js';
import { PERIODS } from '../data/dashboardOptions';
import { formatLongDate } from '../utils/format';
import './DashboardHeader.scss';

/** Dashboard sarlavhasi: salomlashuv, sana, zamonaviy davr tanlash dropdowni, yangilash va eksport. */
const DashboardHeader = ({ period, setPeriod, onRefresh, onExport }) => {
  // Lazy initializer — render paytida impure Date() chaqirilmaydi
  const [today] = useState(() => new Date());
  const greetingRole = sessionIdentity.getItem('educontrol_role') === 'owner' ? 'Super admin' : 'administrator';
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const currentPeriod = PERIODS.find((p) => p.value === period);
  const currentLabel = currentPeriod?.label || '30 kun';

  return (
    <header className="dashboard-header">
      <div className="dashboard-header__left">
        <h1>Boshqaruv paneli</h1>
        <p>Xush kelibsiz, {greetingRole}! <span>{formatLongDate(today)}</span></p>
      </div>

      <div className="dashboard-header__right">
        <div className="period-dropdown-wrap" ref={dropdownRef}>
          <button
            type="button"
            id="period-select-trigger"
            className={`period-dropdown-trigger ${isOpen ? 'is-open' : ''}`}
            onClick={() => setIsOpen((prev) => !prev)}
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            title="Davrni tanlash"
          >
            <span className="period-dropdown-label">{currentLabel}</span>
            <ChevronDown size={16} className={`period-dropdown-icon ${isOpen ? 'is-rotated' : ''}`} />
          </button>

          {isOpen && (
            <ul className="period-dropdown-menu" role="listbox" aria-label="Davrni tanlang">
              {PERIODS.map((p) => {
                const isSelected = p.value === period;
                return (
                  <li
                    key={p.value}
                    role="option"
                    aria-selected={isSelected}
                    className={`period-dropdown-item ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {
                      setPeriod(p.value);
                      setIsOpen(false);
                    }}
                  >
                    <span>{p.label}</span>
                    {isSelected && <Check size={15} className="period-dropdown-check" />}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <button type="button" className="icon-btn" onClick={onRefresh} title="Yangilash" aria-label="Yangilash">
          <RefreshCw size={18} />
        </button>
        <button type="button" className="btn btn--primary" onClick={onExport}>
          <Download size={16} />
          PDF yuklab olish
        </button>
      </div>
    </header>
  );
};

export default DashboardHeader;
