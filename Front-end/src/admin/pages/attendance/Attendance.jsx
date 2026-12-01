import { attendanceWindow } from './attendanceWindow.js';
import { hasAttendanceMarks, monthlyLessonSummary } from './lessonSummary.js';
import { useCollectionState, memoryCache, sessionIdentity } from '../../../api/memoryStore.js';
import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, CreditCard, Save, Search, Users, X } from 'lucide-react';
import StatCard from '../../components/StatCard';
import Card from '../../components/Card';
import Avatar from '../../components/ui/Avatar';
import { useToast } from '../../components/ui/useToast';
import { formatLongDate, formatSom, tashkentDate } from '../../utils/format';
import { logActivity } from '../../activity/activityStore';
import { useStudents } from '../students/useStudents';
import { PAYMENT_STATUSES, getPaymentStatus } from '../students/studentsData';
import { useGroups } from '../groups/groupsStore';
import { formatGroupSchedule } from '../groups/groupsData';
import { parseIso } from '../students/billing';
import { isoDate, usePayments } from '../finance/financeStore';
import '../students/Students.scss';
import './Attendance.scss';
import useReceptionPermissions from '../../../Reception/useReceptionPermissions';

import { useCurrentTime } from '../../useCurrentTime';

const KEY = 'edu-attendance-v1';
const MARKS = {
  p: { label: 'Keldi', icon: Check, tone: 'success' },
  a: { label: 'Kelmadi', icon: X, tone: 'danger' },
};

const Attendance = () => {
  const timestamp = useCurrentTime();
  const toast = useToast();
  const hasPermission = useReceptionPermissions();
  const canEdit = hasPermission('attendance', 'edit');
  const canReceivePayment = hasPermission('payments', 'create');
  const { students, update: updateStudent } = useStudents();
  const { add: addPayment } = usePayments(students);
  const { groups: allGroups } = useGroups();
  const groups = useMemo(() => {
    const assignedCodes = sessionIdentity.getItem('educontrol_role') === 'teacher'
      ? new Set(JSON.parse(memoryCache.getItem(sessionIdentity.getItem('educontrol_teacher_type') === 'support' ? 'edu-support-teachers-v1' : 'edu-teachers-v1') || '[]').find((teacher) => teacher.id === sessionIdentity.getItem('educontrol_teacher_id'))?.groups ?? [])
      : null;
    return allGroups.filter((g) => g.status === 'active' && (!assignedCodes || assignedCodes.has(g.code)));
  }, [allGroups]);
  const [selectedCode, setCode] = useState('');
  const [date, setDate] = useState(tashkentDate);
  const [records, setRecords] = useCollectionState(KEY);
  const [drafts, setDrafts] = useState({});
  const [q, setQ] = useState('');
  const [paymentTarget, setPaymentTarget] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');


  const group = groups.find((g) => g.code === selectedCode) ?? groups[0];
  const code = group?.code ?? '';
  const key = `${code}|${date}`;
  const roster = useMemo(
    () => students.filter((s) => s.group === code && s.status === 'active').sort((a, b) => `${a.lastName}${a.firstName}`.localeCompare(`${b.lastName}${b.firstName}`, 'uz')),
    [students, code],
  );
  const draft = drafts[key];
  const current = draft ?? records[key] ?? {};
  const attendanceMarked = current.lessonStatus !== 'not_held' && hasAttendanceMarks(current);
  const dirty = Boolean(draft);
  const isLessonDay = group?.days.includes(parseIso(date).getDay()) && (!group.startDate || date >= group.startDate);
  const month = date.slice(0, 7);
  const lessonSummary = group && monthlyLessonSummary(group, month, records, timestamp);

  const attendanceTime = attendanceWindow(group, date, timestamp);
  const canMarkNow = isLessonDay && attendanceTime.allowed;

  const recentLessonDates = useMemo(() => {
    if (!group) return [];
    const dates = [];
    const cursor = parseIso(date);
    for (let i = 0; i < 90 && dates.length < 3; i += 1) {
      cursor.setDate(cursor.getDate() - 1);
      const lessonDate = isoDate(cursor);
      if (group.startDate && lessonDate < group.startDate) break;
      if (group.days.includes(cursor.getDay())) dates.push(lessonDate);
    }
    return dates.reverse();
  }, [group, date]);

  const count = (m) => roster.filter((s) => current[s.id] === m).length;
  const marked = roster.filter((s) => current[s.id]).length;
  const debtors = roster.filter((s) => getPaymentStatus(s) !== 'paid').length;
  const rows = roster.filter((s) => `${s.lastName} ${s.firstName} ${s.id}`.toLowerCase().includes(q.trim().toLowerCase()));

  const updateDraft = (patch) => setDrafts((previous) => ({ ...previous, [key]: { ...(previous[key] ?? records[key]), ...patch } }));
  const mark = (id, m) => { if (canEdit && canMarkNow) updateDraft({ [id]: m, lessonStatus: 'held' }); };
  const markAll = (m) => { if (canEdit && canMarkNow && roster.length) updateDraft({ ...Object.fromEntries(roster.map((s) => [s.id, m])), lessonStatus: 'held' }); };
  const save = () => {
    if (!canEdit || !canMarkNow) return;
    const wasSaved = Boolean(records[key]);
    const absent = roster.filter((s) => current[s.id] === 'a').length;
    if (!attendanceMarked && !current.lessonStatus) { toast.error('Davomat yoki dars holatini belgilang.'); return; }
    setRecords((r) => ({ ...r, [key]: attendanceMarked ? { ...current, lessonStatus: 'held' } : current }));
    logActivity({
      module: 'attendance',
      action: 'save',
      severity: 'success',
      title: `${code} · ${date} davomati ${wasSaved ? 'yangilandi' : 'saqlandi'} (${marked}/${roster.length})`,
      entityId: code,
      entityName: code,
      meta: { Sana: date, Belgilangan: `${marked}/${roster.length}`, Kelganlar: count('p'), Kelmaganlar: absent },
      // Ko‘pchilik kelmagan bo‘lsa — muhim ogohlantirish
      notify: roster.length > 0 && absent / roster.length >= 0.4
        ? { category: 'attendance', priority: 'high', title: `${code}: kelmaganlar ko‘p`, message: `${date} sanasida ${absent}/${roster.length} talaba kelmadi`, link: '/admin/attendance' }
        : null,
    });
    setDrafts(({ [key]: _saved, ...remaining }) => remaining);
    toast.success(`${code} · davomat saqlandi (${marked}/${roster.length})`);
  };
  const shift = (n) => {
    const d = parseIso(date);
    d.setDate(d.getDate() + n);
    setDate(isoDate(d));
  };

  const openPayment = (student) => {
    setPaymentTarget(student.id);
    setPaymentAmount(String(Math.min(Number(student.debt) || 0, Number(student.monthlyFee) || Number(student.debt) || 0)));
  };

  const recordPayment = (student) => {
    if (!canReceivePayment) return;
    const amount = Math.round(Number(paymentAmount));
    const debt = Number(student.debt) || 0;
    if (!Number.isFinite(amount) || amount <= 0 || amount > debt) {
      toast.error(`Summa 1 dan ${formatSom(debt)} gacha bo‘lishi kerak.`);
      return;
    }
    const paidAt = tashkentDate();
    addPayment({
      studentId: student.id,
      name: `${student.lastName} ${student.firstName}`,
      group: student.group,
      amount,
      debtApplied: amount,
      method: 'Naqd',
      date: paidAt,
      period: paidAt.slice(0, 7),
    });
    updateStudent(student.id, { debt: Math.max(0, debt - amount) });
    toast.success(`${student.lastName} ${student.firstName} uchun ${formatSom(amount)} to‘lov saqlandi.`);
    setPaymentTarget('');
    setPaymentAmount('');
  };

  return (
    <div className="students-page">
      <div className="page-head">
        <div>
          <h1>Davomat</h1>
          <p>{formatLongDate(parseIso(date))}</p>
        </div>
        <div className="page-head__actions att-date">
          <button type="button" className="icon-btn" onClick={() => shift(-1)} aria-label="Oldingi kun"><ChevronLeft size={18} /></button>
          <input type="date" className="input" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button type="button" className="icon-btn" onClick={() => shift(1)} aria-label="Keyingi kun"><ChevronRight size={18} /></button>
          <button type="button" className="btn btn--secondary" onClick={() => setDate(tashkentDate())}>Bugun</button>
        </div>
      </div>

      <div className="att-layout">
          <aside className="att-groups" aria-label="Guruhlar">
            <div className="att-groups__header">
              <span>Faol guruhlar ({groups.length})</span>
            </div>
            {groups.length === 0 ? (
              <div className="att-groups__empty">
                <Users size={20} className="att-groups__empty-icon" aria-hidden="true" />
                <span>Faol guruhlar mavjud emas</span>
              </div>
            ) : (
              groups.map((g) => {
                const n = students.filter((s) => s.group === g.code && s.status === 'active').length;
                const record = records[`${g.code}|${date}`];
                const done = record?.lessonStatus === 'held' || hasAttendanceMarks(record);
                const scheduled = g.days.includes(parseIso(date).getDay()) && (!g.startDate || date >= g.startDate);
                return (
                  <button key={g.code} type="button" className={`att-group${g.code === code ? ' is-active' : ''}`} onClick={() => setCode(g.code)}>
                    <span className="att-group__top">
                      <strong>{g.code}</strong>
                      {record?.lessonStatus === 'not_held' ? <span className="badge badge--danger">O‘tilmadi</span> : done ? <span className="badge badge--success">O‘tildi</span> : scheduled ? <span className="badge badge--warning">Kutilmoqda</span> : <span className="badge badge--muted">Dars yo‘q</span>}
                    </span>
                    <span className="att-group__meta">{g.course} · {g.start}–{g.end}</span>
                    <span className="att-group__meta"><Users size={13} /> {n} talaba · {g.room}</span>
                  </button>
                );
              })
            )}
          </aside>

        <div className="att-main">
          {lessonSummary && (
            <Card title="Oylik darslar" subtitle={new Intl.DateTimeFormat('uz-UZ', { month: 'long', year: 'numeric' }).format(parseIso(`${month}-01`))}>
              <dl className="att-month-summary">
                <div><dt>Rejalashtirilgan</dt><dd>{lessonSummary.planned}</dd></div>
                <div><dt>O‘tilgan</dt><dd>{lessonSummary.held}</dd></div>
                <div><dt>O‘tilmagan</dt><dd>{lessonSummary.notHeld}</dd></div>
                <div><dt>Vaqti o‘tgan, holati noma’lum</dt><dd>{lessonSummary.unconfirmed}</dd></div>
                <div><dt>Kutilayotgan</dt><dd>{lessonSummary.upcoming}</dd></div>
              </dl>
            </Card>
          )}
          <div className="students-stats">
            <StatCard title="Keldi" value={String(count('p'))} icon={Check} tone="success" />
            <StatCard title="Kelmadi" value={String(count('a'))} icon={X} tone="danger" />
            <StatCard title="Qarzdor talabalar" value={String(debtors)} icon={AlertTriangle} tone="danger" />
          </div>

          <Card
            className="students-card"
            title={group ? `${group.code} · ${group.course}` : 'Guruh tanlang'}
            subtitle={group ? formatGroupSchedule(group) : ''}
            actions={
              <>
                {!canEdit && attendanceMarked && <span className="badge badge--success">Dars o‘tildi</span>}
                {canEdit && <select className={`att-lesson-status att-lesson-status--${attendanceMarked ? 'held' : current.lessonStatus || 'pending'}`} disabled={!canMarkNow} aria-label="Dars holati" value={attendanceMarked ? 'held' : current.lessonStatus || ''} onChange={(e) => updateDraft({ lessonStatus: e.target.value })}>
                  {!attendanceMarked && <option value="">Dars holatini tanlang</option>}
                  <option value="held">Dars o‘tildi</option>
                  <option value="not_held">Dars o‘tilmadi</option>
                </select>}
                {canEdit && <button type="button" className="btn btn--secondary" disabled={!canMarkNow || !roster.length} onClick={() => markAll('p')}>Hammasi keldi</button>}
                {canEdit && <button type="button" className="btn btn--primary" disabled={!dirty || !canMarkNow} onClick={save}><Save size={15} /> Saqlash</button>}
              </>
            }
          >
            {isLessonDay && !attendanceTime.allowed && <div className="att-note"><AlertTriangle size={16}/>{attendanceTime.message}</div>}
            {!isLessonDay && group && (
              <div className="att-note"><AlertTriangle size={16} /> Bu kun guruhning dars kuni emas — davomat va dars holatini belgilash mumkin emas.</div>
            )}
            <div className="toolbar">
              <div className="toolbar__search">
                <Search size={16} className="toolbar__search-icon" aria-hidden="true" />
                <input className="input" placeholder="Talaba qidirish…" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <span className="att-progress">{marked}/{roster.length} belgilandi{dirty && ' · saqlanmagan'}</span>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Talaba</th>
                    <th>To‘lov holati</th>
                    {recentLessonDates.map((lessonDate) => (
                      <th key={lessonDate} className="att-history-head">
                        {new Intl.DateTimeFormat('uz-UZ', { weekday: 'short' }).format(parseIso(lessonDate))}<br />
                        {new Intl.DateTimeFormat('uz-UZ', { day: '2-digit', month: '2-digit' }).format(parseIso(lessonDate))}
                      </th>
                    ))}
                    <th>{date === tashkentDate(timestamp) ? 'Bugungi davomat' : 'Davomat'}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const pay = getPaymentStatus(s);
                    return (
                      <tr key={s.id}>
                        <td>
                          <div className="att-student">
                            <Avatar firstName={s.firstName} lastName={s.lastName} />
                            <div><strong>{s.lastName} {s.firstName}</strong><span className="data-table__muted">{s.id}</span></div>
                          </div>
                        </td>
                        <td>
                          <span className={`badge badge--${PAYMENT_STATUSES[pay].tone}`}>{PAYMENT_STATUSES[pay].label}</span>
                          {s.debt > 0 && <span className="debt att-debt">{formatSom(s.debt)}</span>}
                          {canReceivePayment && Number(s.debt) > 0 && (paymentTarget === s.id ? (
                            <div className="att-payment-form">
                              <label>Summa<input type="number" min="1" max={s.debt} step="1000" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} /></label>
                              <div><button type="button" className="btn btn--primary btn--sm" onClick={() => recordPayment(s)}>To‘lash</button><button type="button" className="btn btn--ghost btn--sm" onClick={() => setPaymentTarget('')}>Bekor</button></div>
                            </div>
                          ) : (
                            <button type="button" className="att-payment-open" onClick={() => openPayment(s)}><CreditCard size={14} /> To‘lov kiritish</button>
                          ))}
                        </td>
                        {recentLessonDates.map((lessonDate) => {
                          const mark = records[`${code}|${lessonDate}`]?.[s.id];
                          return (
                            <td key={lessonDate} className="att-history-cell" aria-label={`${lessonDate} davomat`}>
                              {mark === 'p' ? <Check className="att-history-check" size={17} aria-label="Keldi" /> : mark === 'a' ? <X className="att-history-absent" size={17} aria-label="Kelmadi" /> : <span className="data-table__muted">—</span>}
                            </td>
                          );
                        })}
                        <td>
                          <div className="att-marks" role="group" aria-label={`${s.lastName} ${s.firstName} davomati`}>
                            {Object.entries(MARKS).map(([m, { label, icon: Icon, tone }]) => (
                              <button key={m} type="button" title={label} aria-pressed={current[s.id] === m} disabled={!canEdit || !canMarkNow} className={`att-mark att-mark--${tone}${current[s.id] === m ? ' is-on' : ''}`} onClick={() => mark(s.id, m)}>
                                <Icon size={15} /><span>{label}</span>
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!rows.length && <tr><td colSpan={3 + recentLessonDates.length} className="empty-text">Bu guruhda talaba topilmadi</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};

export default Attendance;
