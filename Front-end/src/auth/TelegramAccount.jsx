import { useEffect, useState } from 'react';
import Card from '../admin/components/Card';
import { apiRequest } from '../api/backend';
import './TelegramAccount.scss';

export default function TelegramAccount() {
  const [status, setStatus] = useState(null);
  const [code, setCode] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    apiRequest('/telegram', { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setStatus(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => setCode(null), Math.max(0, Date.parse(code.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [code]);

  async function request(action) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action === 'issue') {
        setCode(await apiRequest('/telegram/code', { method: 'POST', body: '{}' }));
        return;
      }
      const result = await apiRequest('/telegram', action === 'unlink' ? { method: 'DELETE', body: '{}' } : {});
      setStatus(result);
      if (result.linked || action === 'unlink') setCode(null);
      if (action === 'unlink') setNotice('Telegram bog‘lanishi uzildi.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    setError('');
    try {
      await navigator.clipboard.writeText(code.code);
      setNotice('Bog‘lash kodi nusxalandi.');
    } catch {
      setNotice('');
      setError('Kodni avtomatik nusxalab bo‘lmadi. Uni belgilab nusxalang.');
    }
  }

  const expiry = code && new Intl.DateTimeFormat('uz-Latn', {
    timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(new Date(code.expiresAt));

  return <Card title="Telegram bot" subtitle="EduControl AI botiga akkauntingizni bog‘lang.">
    <div className="student-form">
      <p role="status">{status?.linked ? 'Akkaunt bog‘langan.' : status?.enabled ? 'Akkaunt bog‘lanmagan.' : status ? 'Telegram bot bu hisob uchun mavjud emas.' : busy ? 'Holat yuklanmoqda…' : 'Holatni tekshirib bo‘lmadi.'}</p>
      {status?.botUrl && <a href={status.botUrl} target="_blank" rel="noreferrer">EduControl AI botini ochish</a>}
      {code && <label className="field">
        <span className="field__label">Bir martalik kod</span>
        <input className="input" readOnly value={code.code} spellCheck={false} />
        <span className="field__hint">Kodni botning shaxsiy chatiga yuboring. Kod Toshkent vaqti bilan {expiry} gacha amal qiladi.</span>
      </label>}
      {error && <p className="field__error" role="alert">{error}</p>}
      {notice && <p className="field__hint" role="status">{notice}</p>}
      <div className="telegram-account__actions">
        {status?.enabled && !status.linked && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => request('issue')}>{code ? 'Yangi kod olish' : 'Bog‘lash kodi olish'}</button>}
        {code && <button type="button" className="btn btn--secondary" disabled={busy} onClick={copy}>Kodni nusxalash</button>}
        {status?.linked && <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => request('unlink')}>Telegramni uzish</button>}
        <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => request('refresh')}>Holatni yangilash</button>
      </div>
    </div>
  </Card>;
}
