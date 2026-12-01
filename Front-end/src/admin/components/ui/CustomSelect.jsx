import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import './CustomSelect.scss';

const CustomSelect = ({ value, onChange, options = [], placeholder = 'Tanlang', className = '', 'aria-label': ariaLabel }) => {
  const [isOpen, setIsOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setIsOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const selected = options.find((option) => String(option.value) === String(value));
  const label = selected ? selected.label : placeholder;

  return (
    <div className={`custom-select-wrap ${className}`} ref={wrapRef}>
      <button
        type="button"
        className={`custom-select-trigger ${isOpen ? 'is-open' : ''}`}
        onClick={() => setIsOpen((open) => !open)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        title={label}
      >
        <span className="custom-select-label">{label}</span>
        <ChevronDown size={15} className={`custom-select-icon ${isOpen ? 'is-rotated' : ''}`} />
      </button>
      {isOpen && (
        <ul className="custom-select-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((option) => {
            const isSelected = String(option.value) === String(value);
            return (
              <li
                key={option.value}
                role="option"
                aria-selected={isSelected}
                className={`custom-select-item ${isSelected ? 'is-selected' : ''}`}
                onClick={() => { onChange(option.value); setIsOpen(false); }}
              >
                <span>{option.label}</span>
                {isSelected && <Check size={14} className="custom-select-check" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default CustomSelect;
