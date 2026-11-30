import { sessionIdentity } from '../../../api/memoryStore.js';
import { useMemo, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Users, AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, CalendarDays, Download, Layers3, Plus, Receipt, Search, TrendingUp, Wallet } from 'lucide-react';
import StatCard from '../../components/StatCard';
import Card from '../../components/Card';
import Modal from '../../components/ui/Modal';
import { useToast } from '../../components/ui/useToast';
import { downloadPdf } from '../../utils/pdf';
import { formatDate, formatPhone, formatSom, tashkentDate } from '../../utils/format';
import { useStudents } from '../students/useStudents';
import { PAYMENT_STATUSES, getPaymentStatus } from '../students/studentsData';
import { EXPENSE_CATEGORIES, METHODS, categoryLabel, isoDate, useExpenses, usePayments } from './financeStore';
import { loadRoles } from '../users-roles/usersStore';
import { loadGroups } from '../groups/groupsStore';
import { loadCourses } from '../courses/coursesStore';
import useReceptionPermissions from '../../../Reception/useReceptionPermissions';
import { useSalary } from './salaryStore';
import { useCurrentTime } from '../../useCurrentTime';
import '../students/Students.scss';
import './Finance.scss';

const TABS = [
  { to: '/admin/finance', label: 'Umumiy ko‘rinish', icon: Wallet, end: true },
  { to: '/admin/payments', label: 'To‘lovlar', icon: Receipt },
  { to: '/admin/debts', label: 'Qarzdorlik', icon: AlertTriangle },
  { to: '/admin/expenses', label: 'Xarajatlar', icon: Banknote },
  { to: '/admin/salaries', label: 'Ish haqi', icon: Users },
];
const MONTHS = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
const MONTH_NAMES = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const monthLabel = (key) => {
  const [year, month] = key.split('-');
  return `${MONTH_NAMES[Number(month) - 1]} ${year}`;
};
const sum = (list) => list.reduce((total, item) => total + (Number(item.amount) || 0), 0);
const axisMoney = new Intl.NumberFormat('uz-UZ', { notation: 'compact' });
const inMonth = (date, month) => month === 'all' || date?.slice(0, 7) === month;
const fullName = (s) => `${s.lastName} ${s.firstName}`;
const monthlyTotals = (entries) => {
  const totals = new Map();
  for (const entry of entries) {
    const month = entry.date?.slice(0, 7);
    totals.set(month, (totals.get(month) ?? 0) + (Number(entry.amount) || 0));
  }
  return totals;
};
const monthlyChange = (amount, previous) => previous > 0 ? Math.round((amount - previous) / previous * 100) : undefined;
const OPERATION_TYPES = [['all', 'Barchasi'], ['payment', 'Tushum'], ['expense', 'Xarajat'], ['payroll', 'Ish haqi']];
const OPERATION_PAGE_SIZE = 8;

export const FinTabs = ({ onNavigate }) => {
  const location = useLocation();
  const base = location.pathname.split('/')[1];
  const role = loadRoles().find((item) => item.id === sessionIdentity.getItem('educontrol_role'));
  const tabs = TABS.filter(({ to }) => role?.id === 'owner' || role?.permissions?.includes(`${to.slice('/admin/'.length)}.view`));
  return (
  <nav className="fin-tabs" aria-label="Moliya bo‘limlari">
    {tabs.map(({ to, label, icon: Icon, end }) => (
      <NavLink key={to} to={`/${base}${to.slice('/admin'.length)}`} end={end} className={({ isActive }) => `fin-tab${isActive ? ' is-active' : ''}`} onClick={onNavigate}><Icon size={16} /> {label}</NavLink>
    ))}
  </nav>
  );
};

const Finance = ({ view = 'overview' }) => {
  const toast = useToast();
  const can = useReceptionPermissions();
  const canReceive = can('payments', 'create');
  const canAddExpense = can('expenses', 'create');
  const canSeeIncome = can('payments');
  const canSeeExpenses = can('expenses');
  const canSeePayroll = can('salaries') && ['owner', 'admin'].includes(sessionIdentity.getItem('educontrol_role'));
  const { entries: salaryEntries } = useSalary();
  const { students, update } = useStudents();
  const { payments, add: addPayment } = usePayments(students);
  const { expenses, add: addExpense } = useExpenses();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [payFor, setPayFor] = useState(null); // null | '' | studentId
  const [expOpen, setExpOpen] = useState(false);
  const [limit, setLimit] = useState(20);
  const [revenueOpen, setRevenueOpen] = useState(false);
  const [period, setPeriod] = useState('');
  const [operationType, setOperationType] = useState('all');
  const [operationPage, setOperationPage] = useState(0);
  const selectPeriod = (value) => { setPeriod(value); setOperationPage(0); };

  const timestamp = useCurrentTime();
  const monthKey = tashkentDate(timestamp).slice(0, 7);
  const selectedMonth = period || monthKey;
  const salaryPayments = useMemo(() => salaryEntries.filter((entry) => entry.kind === 'pay' || entry.kind === 'advance'), [salaryEntries]);
  const months = [...new Set([monthKey, ...[
    ...(canSeeIncome ? payments : []), ...(canSeeExpenses ? expenses : []), ...(canSeePayroll ? salaryPayments : []),
  ].map((entry) => entry.date?.slice(0, 7)).filter((month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month))])].sort().reverse();
  const periodPayments = payments.filter((entry) => inMonth(entry.date, selectedMonth));
  const periodExpenses = expenses.filter((entry) => inMonth(entry.date, selectedMonth));
  const periodPayroll = salaryPayments.filter((entry) => inMonth(entry.date, selectedMonth));
  const income = sum(periodPayments);
  const expensesTotal = sum(periodExpenses);
  const payrollTotal = canSeePayroll ? sum(periodPayroll) : 0;
  const outflow = expensesTotal + payrollTotal;
  const balance = income - outflow;
  const balanceLabel = canSeePayroll ? 'Sof pul oqimi' : 'Tushum − qayd etilgan xarajatlar';
  const debtors = useMemo(
    () => students.filter((s) => s.debt > 0 && (s.status === 'active' || s.status === 'dropped')).sort((a, b) => b.debt - a.debt),
    [students],
  );
  const totalDebt = sum(debtors.map((s) => ({ amount: s.debt })));
  const revenueBreakdown = revenueOpen ? (() => {
    const studentById = new Map(students.map((student) => [student.id, student]));
    const groupTotals = new Map();
    const courseTotals = new Map();
    periodPayments.forEach((payment) => {
      const group = payment.group || studentById.get(payment.studentId)?.group || 'Guruh ko‘rsatilmagan';
      const course = payment.course || studentById.get(payment.studentId)?.course || 'Kurs ko‘rsatilmagan';
      groupTotals.set(group, (groupTotals.get(group) || 0) + Number(payment.amount || 0));
      courseTotals.set(course, (courseTotals.get(course) || 0) + Number(payment.amount || 0));
    });
    return {
      groups: [...new Set([...loadGroups().map((group) => group.code), ...groupTotals.keys()])]
        .map((name) => ({ name, amount: groupTotals.get(name) || 0 }))
        .sort((a, b) => b.amount - a.amount),
      courses: [...new Set([...loadCourses().map((course) => course.name), ...courseTotals.keys()])]
        .map((name) => ({ name, amount: courseTotals.get(name) || 0 }))
        .sort((a, b) => b.amount - a.amount),
      total: income,
    };
  })() : null;

  const chartEnd = selectedMonth === 'all' ? months[0] : selectedMonth;
  const [chartYear, chartMonth] = chartEnd.split('-').map(Number);
  const incomeByMonth = useMemo(() => monthlyTotals(payments), [payments]);
  const expensesByMonth = useMemo(() => monthlyTotals(expenses), [expenses]);
  const payrollByMonth = useMemo(() => monthlyTotals(salaryPayments), [salaryPayments]);
  const chart = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(chartYear, chartMonth - 6 + index, 1);
    const key = isoDate(date).slice(0, 7);
    return {
      name: `${MONTHS[date.getMonth()]} ${String(date.getFullYear()).slice(-2)}`,
      Tushum: incomeByMonth.get(key) ?? 0,
      Chiqim: (expensesByMonth.get(key) ?? 0) + (canSeePayroll ? payrollByMonth.get(key) ?? 0 : 0),
    };
  });
  const categories = new Map(EXPENSE_CATEGORIES.map(({ value, label }) => [value, { label, amount: 0 }]));
  for (const expense of periodExpenses) {
    const category = categories.get(expense.category) ?? { label: expense.category || 'Boshqa', amount: 0 };
    category.amount += Number(expense.amount) || 0;
    categories.set(expense.category, category);
  }
  const byCategory = [...categories.entries()].filter(([, category]) => category.amount > 0)
    .sort(([, a], [, b]) => b.amount - a.amount);
  const periodLabel = selectedMonth === 'all' ? 'Barcha davr' : monthLabel(selectedMonth);
  const summaryRows = [
    ...(canSeeIncome ? [[`Qabul qilingan to‘lovlar (${periodPayments.length})`, income]] : []),
    ...(canSeeExpenses ? [[`Xarajatlar jurnalidagi yozuvlar (${periodExpenses.length})`, expensesTotal]] : []),
    ...(canSeePayroll ? [[`Ish haqi jurnalidagi to‘lov va avanslar (${periodPayroll.length})`, payrollTotal]] : []),
    ...(canSeeIncome && canSeeExpenses ? [[canSeePayroll ? 'Tushum − xarajatlar − ish haqi va avanslar' : balanceLabel, balance]] : []),
  ];
  const operationTypes = OPERATION_TYPES.filter(([type]) => type === 'all' || (type === 'payment' && canSeeIncome) || (type === 'expense' && canSeeExpenses) || (type === 'payroll' && canSeePayroll));
  const operations = view === 'overview' ? [
    ...(canSeeIncome ? periodPayments.map((entry) => ({
      ...entry, kind: 'payment', label: 'Tushum', title: entry.name || 'Talaba to‘lovi', detail: [entry.group, entry.method].filter(Boolean).join(' · '),
    })) : []),
    ...(canSeeExpenses ? periodExpenses.map((entry) => ({
      ...entry, kind: 'expense', label: 'Xarajat', title: entry.title || 'Xarajat', detail: categoryLabel(entry.category),
    })) : []),
    ...(canSeePayroll ? periodPayroll.map((entry) => ({
      ...entry, kind: 'payroll', label: 'Ish haqi', title: entry.kind === 'advance' ? 'Ish haqi avansi' : 'Ish haqi to‘lovi', detail: entry.method,
    })) : []),
  ].filter((entry) => operationType === 'all' || entry.kind === operationType)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '')) : [];
  const lastOperationPage = Math.max(0, Math.ceil(operations.length / OPERATION_PAGE_SIZE) - 1);
  const page = Math.min(operationPage, lastOperationPage);
  const recentOperations = operations.slice(page * OPERATION_PAGE_SIZE, (page + 1) * OPERATION_PAGE_SIZE);
  const periodPicker = <label className="finance-revenue__period">Hisob davri
    <select className="input" value={selectedMonth} onChange={(event) => selectPeriod(event.target.value)}>
      <option value="all">Barcha davr</option>
      {months.map((month) => <option key={month} value={month}>{monthLabel(month)}{month === monthKey ? ' (joriy oy)' : ''}</option>)}
    </select>
  </label>;

  const match = (text) => text.toLowerCase().includes(q.trim().toLowerCase());
  const debtRows = debtors.filter((s) => (filter === 'all' || getPaymentStatus(s) === filter) && match(`${fullName(s)} ${s.id} ${s.group}`));

  const submitPayment = (data) => {
    const s = students.find((x) => x.id === data.studentId);
    if (!s) return;
    const debtApplied = Math.min(Number(s.debt) || 0, data.amount);
    addPayment({ ...data, debtApplied, name: fullName(s), group: s.group, period: data.date.slice(0, 7) });
    update(s.id, { debt: Math.max(0, (Number(s.debt) || 0) - debtApplied) });
    toast.success(`${fullName(s)} · ${formatSom(data.amount)} to‘lov qabul qilindi`);
    setPayFor(null);
  };
  const submitExpense = (data) => {
    addExpense(data);
    toast.success('Xarajat qo‘shildi');
    setExpOpen(false);
  };
  const switchFilter = (v) => { setFilter(v); setLimit(20); };

  const titles = { overview: 'Moliya', payments: 'To‘lovlar', debts: 'Qarzdorlik', expenses: 'Xarajatlar' };
  const renderToolbar = (options, placeholder) => (
    <div className="toolbar">
      <div className="status-tabs">
        {options.map(([v, l]) => (
          <button key={v} type="button" className={filter === v ? 'status-tab is-active' : 'status-tab'} onClick={() => switchFilter(v)}>{l}</button>
        ))}
      </div>
      <div className="toolbar__search">
        <Search size={16} className="toolbar__search-icon" aria-hidden="true" />
        <input className="input" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
    </div>
  );

  return (
    <div className={`students-page finance-page${view === 'overview' ? ' finance-page--overview' : ''}`}>
      <div className="page-head">
        <div><h1>{titles[view]}</h1><p>Tushum, qarzdorlik va xarajatlar nazorati</p></div>
        <div className="page-head__actions">
          {view === 'overview' && canSeeIncome && <button type="button" className="btn btn--secondary" onClick={() => setRevenueOpen(true)}><Layers3 size={16} /> Guruhlar va kurslar tushumi</button>}
          {canAddExpense && (view === 'overview' || view === 'expenses') ? <button type="button" className="btn btn--secondary" onClick={() => setExpOpen(true)}><Plus size={16} /> Xarajat</button> : null}
          {canReceive && <button type="button" className="btn btn--primary" onClick={() => setPayFor('')}><Plus size={16} /> To‘lov qabul qilish</button>}
        </div>
      </div>

      <FinTabs onNavigate={() => { setFilter('all'); setQ(''); setLimit(20); }} />

      {view === 'overview' && <div className="fin-period-bar">
        <div className="fin-period-bar__current"><CalendarDays size={19} aria-hidden="true" /><strong>{periodLabel}</strong></div>
        {periodPicker}
        {selectedMonth !== monthKey && <button type="button" className="btn btn--secondary" onClick={() => selectPeriod('')}>Joriy oy</button>}
        {can('finance', 'export') && !!summaryRows.length && <button type="button" className="btn btn--secondary fin-period-bar__export" onClick={() => downloadPdf(`moliya-${selectedMonth}.pdf`, [['Ko‘rsatkich', periodLabel], ...summaryRows.map(([label, amount]) => [label, formatSom(amount)])])}><Download size={16} /> Davr hisoboti</button>}
      </div>}
      <div className="students-stats">
        {view === 'overview' && canSeeIncome && <StatCard title="Davr tushumi" value={formatSom(income)} icon={Wallet} tone="success" change={selectedMonth !== 'all' ? monthlyChange(income, chart[4].Tushum) : undefined} />}
        {view === 'overview' && canSeeExpenses && <StatCard title={canSeePayroll ? 'Davr chiqimi' : 'Qayd etilgan xarajatlar'} value={formatSom(outflow)} icon={Banknote} tone="warning" change={selectedMonth !== 'all' ? monthlyChange(outflow, chart[4].Chiqim) : undefined} invertChange />}
        {view === 'overview' && canSeeIncome && canSeeExpenses && <StatCard title={balanceLabel} value={formatSom(balance)} icon={TrendingUp} tone={balance >= 0 ? 'primary' : 'danger'} />}
        {(view === 'debts' || can('debts')) && <StatCard title={`Joriy jami qarz (${debtors.length} talaba)`} value={formatSom(totalDebt)} icon={AlertTriangle} tone="danger" />}
      </div>

      {view === 'overview' && (
        <div className="fin-grid fin-grid--overview">
          {!!summaryRows.length && <Card className="fin-summary" title="Davr hisob-kitobi" subtitle={periodLabel}>
            <ul className="fin-list">
              {summaryRows.map(([label, amount]) => <li key={label}><span>{label}</span><strong>{formatSom(amount)}</strong></li>)}
            </ul>
            {canSeePayroll && <p className="fin-hint">Hisob amaldagi to‘lov sanasi bo‘yicha yuritiladi. Ish haqi to‘lovi ikkala jurnalda qayd etilsa, chiqimga ikki marta kiradi.</p>}
          </Card>}
          {(canSeeIncome || canSeeExpenses) && <Card className="fin-trend" title={canSeeIncome && canSeeExpenses ? 'Tushum va chiqim' : canSeeIncome ? 'Tushum dinamikasi' : 'Chiqim dinamikasi'} subtitle={`${monthLabel(chartEnd)} bilan yakunlangan 6 oy`}>
            <div className="fin-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" stroke="var(--text-muted)" tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--text-muted)" tickLine={false} axisLine={false} tickFormatter={(v) => axisMoney.format(v)} width={44} />
                  <Tooltip formatter={(v) => formatSom(v)} contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8 }} cursor={{ fill: 'var(--surface-2)' }} />
                  <Legend />
                  {canSeeIncome && <Bar dataKey="Tushum" fill="var(--chart-2)" radius={[4, 4, 0, 0]} maxBarSize={33} />}
                  {canSeeExpenses && <Bar dataKey="Chiqim" fill="var(--chart-3)" radius={[4, 4, 0, 0]} maxBarSize={33} />}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>}
          {canSeeExpenses && <Card title="Xarajatlar jurnali tarkibi" subtitle={periodLabel}>
            <ul className="fin-split">
              {byCategory.map(([category, c]) => (
                <li key={category}>
                  <div><span>{c.label}</span><strong>{formatSom(c.amount)}</strong></div>
                  <span className="fin-bar"><span style={{ width: `${Math.round(c.amount / expensesTotal * 100)}%` }} /></span>
                </li>
              ))}
              {!byCategory.length && <li className="empty-text">Tanlangan davrda xarajat yo‘q</li>}
            </ul>
          </Card>}
          {can('debts') && <Card title="Eng katta qarzdorlar" subtitle="Joriy qoldiq" actions={<Link className="btn btn--secondary btn--sm" to="../debts">Qarzdorlik</Link>}>
            <ul className="fin-list">
              {!debtors.length && <li className="empty-text">Qarzdor talaba yo‘q</li>}
              {debtors.slice(0, 6).map((s) => (
                <li key={s.id}><div><strong>{fullName(s)}</strong><span className="data-table__muted">{s.group} · {formatPhone(s.parentPhone)}</span></div><span className="debt">{formatSom(s.debt)}</span></li>
              ))}
            </ul>
          </Card>}
          {(canSeeIncome || canSeeExpenses || canSeePayroll) && <Card className="fin-operations" title="So‘nggi operatsiyalar" subtitle={periodLabel} actions={
            <select className="input" aria-label="Operatsiya turi" value={operationType} onChange={(event) => { setOperationType(event.target.value); setOperationPage(0); }}>
              {operationTypes.map(([type, label]) => <option key={type} value={type}>{label}</option>)}
            </select>
          }>
            <div className="table-wrap">
              <table className="data-table fin-operations__table">
                <thead><tr><th scope="col">Operatsiya</th><th scope="col">Sana</th><th scope="col">Turi</th><th scope="col">Summa</th></tr></thead>
                <tbody>
                  {recentOperations.map((entry) => {
                    const incoming = entry.kind === 'payment';
                    const Icon = incoming ? ArrowDownLeft : ArrowUpRight;
                    return <tr key={`${entry.kind}:${entry.id}`}>
                      <td><div className="fin-operations__entry">
                        <span className={`fin-operations__icon${incoming ? ' is-incoming' : ''}`}><Icon size={17} aria-hidden="true" /></span>
                        <div><strong>{entry.title}</strong>{entry.detail && <span className="data-table__muted">{entry.detail}</span>}</div>
                      </div></td>
                      <td>{formatDate(entry.date)}</td>
                      <td>{entry.label}</td>
                      <td className={incoming ? 'fin-plus' : ''}>{incoming ? '+' : '−'}{formatSom(entry.amount)}</td>
                    </tr>;
                  })}
                  {!recentOperations.length && <tr><td colSpan={4} className="empty-text">Bu davrda operatsiya yo‘q</td></tr>}
                </tbody>
              </table>
            </div>
            {lastOperationPage > 0 && <div className="fin-operations__pagination">
              <span>{page * OPERATION_PAGE_SIZE + 1}–{Math.min((page + 1) * OPERATION_PAGE_SIZE, operations.length)} / {operations.length}</span>
              <button type="button" className="btn btn--secondary btn--sm" disabled={page === 0} onClick={() => setOperationPage(page - 1)}>Oldingi</button>
              <button type="button" className="btn btn--secondary btn--sm" disabled={page === lastOperationPage} onClick={() => setOperationPage(page + 1)}>Keyingi</button>
            </div>}
          </Card>}
        </div>
      )}

      {view === 'debts' && (
        <Card className="students-card" title="Qarzdor talabalar" actions={<button type="button" className="btn btn--secondary btn--sm" onClick={() => downloadPdf('qarzdorlar.pdf', [['Talaba', 'Guruh', 'Ota-ona tel.', 'Qarz'], ...debtRows.map((s) => [fullName(s), s.group, formatPhone(s.parentPhone), s.debt])])}><Download size={15} /> PDF</button>}>
          {renderToolbar([['all', 'Hammasi'], ['unpaid', 'Qarzdor'], ['partial', 'Qisman']], 'Talaba yoki guruh…')}
          <p className="fin-hint">Tanlangan talabalar qarzi ({debtRows.length}) · {formatSom(sum(debtRows.map((student) => ({ amount: student.debt }))))}</p>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Talaba</th><th>Guruh</th><th>Ota-ona tel.</th><th>Holat</th><th style={{ textAlign: 'right' }}>Qarz</th><th><span className="sr-only">Amal</span></th></tr></thead>
              <tbody>
                {debtRows.slice(0, limit).map((s) => {
                  const st = PAYMENT_STATUSES[getPaymentStatus(s)];
                  return (
                    <tr key={s.id}>
                      <td><strong>{fullName(s)}</strong> <span className="data-table__muted">{s.id}</span></td><td>{s.group}</td><td className="data-table__muted">{formatPhone(s.parentPhone)}</td>
                      <td><span className={`badge badge--${st.tone}`}>{st.label}</span></td><td style={{ textAlign: 'right' }}><span className="debt">{formatSom(s.debt)}</span></td>
                      <td>{canReceive && <button type="button" className="btn btn--secondary btn--sm" onClick={() => setPayFor(s.id)}>To‘lov</button>}</td>
                    </tr>
                  );
                })}
                {!debtRows.length && <tr><td colSpan={6} className="empty-text">Qarzdor talaba yo‘q</td></tr>}
              </tbody>
            </table>
          </div>
          {debtRows.length > limit && <button type="button" className="btn btn--ghost fin-more" onClick={() => setLimit(limit + 20)}>Yana ko‘rsatish ({debtRows.length - limit})</button>}
        </Card>
      )}

      {payFor !== null && <PaymentModal key={payFor} students={students} initial={payFor} onClose={() => setPayFor(null)} onSubmit={submitPayment} />}
      {expOpen && <ExpenseModal onClose={() => setExpOpen(false)} onSubmit={submitExpense} />}
      {revenueBreakdown && <Modal open onClose={() => setRevenueOpen(false)} title="Guruhlar va kurslar tushumi" subtitle="Qabul qilingan to‘lovlar bo‘yicha daromad taqsimoti" size="lg">
        <div className="finance-revenue">
          {periodPicker}
          <div className="finance-revenue__total"><span>Jami tushum</span><strong>{formatSom(revenueBreakdown.total)}</strong></div>
          <div className="finance-revenue__columns">
            {[['Guruhlar kesimida', revenueBreakdown.groups], ['Kurslar kesimida', revenueBreakdown.courses]].map(([title, rows]) => <section className="finance-revenue__section" key={title}>
              <h3>{title}</h3>
              <div className="finance-revenue__list">{rows.map((row) => <div key={row.name}><span>{row.name}</span><strong>{formatSom(row.amount)}</strong></div>)}</div>
            </section>)}
          </div>
        </div>
      </Modal>}
    </div>
  );
};

export const PaymentModal = ({ students, initial, onClose, onSubmit }) => {
  const list = useMemo(() => students.filter((s) => s.status === 'active' || s.debt > 0).sort((a, b) => (b.debt > 0) - (a.debt > 0) || fullName(a).localeCompare(fullName(b), 'uz')), [students]);
  const [studentId, setStudentId] = useState(initial);
  const [amount, setAmount] = useState(initial ? String(students.find((s) => s.id === initial)?.debt || '') : '');
  const [method, setMethod] = useState(METHODS[0]);
  const [date, setDate] = useState(tashkentDate);
  const student = students.find((s) => s.id === studentId);
  const value = Number(amount) || 0;
  const valid = student && Number.isSafeInteger(value) && value > 0 && !!date;
  return (
    <Modal open onClose={onClose} title="To‘lov qabul qilish" subtitle="To‘lov avval qarzni yopadi, ortgan summa avans bo‘ladi" size="sm"
      footer={<><button type="button" className="btn btn--secondary" onClick={onClose}>Bekor qilish</button><button type="button" className="btn btn--primary" disabled={!valid} onClick={() => onSubmit({ studentId, amount: value, method, date })}>Qabul qilish</button></>}>
      <div className="fin-form">
        <label>Talaba
          <select className="input" value={studentId} onChange={(e) => { setStudentId(e.target.value); setAmount(String(students.find((s) => s.id === e.target.value)?.debt || '')); }}>
            <option value="">Tanlang…</option>
            {list.map((s) => <option key={s.id} value={s.id}>{fullName(s)} · {s.group}{s.debt ? ` · qarz ${formatSom(s.debt)}` : ''}</option>)}
          </select>
        </label>
        <label>Summa (so‘m)<input className="input" type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        {student && <p className="fin-hint">Joriy qarz: <strong>{formatSom(student.debt)}</strong> → to‘lovdan keyin: <strong>{formatSom(Math.max(0, student.debt - value))}</strong></p>}
        {student && value > student.debt && <p className="fin-hint">Avans · {formatSom(value - student.debt)}</p>}
        <label>To‘lov usuli<select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></label>
        <label>Sana<input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
    </Modal>
  );
};

export const ExpenseModal = ({ initial, onClose, onSubmit }) => {
  const [f, setF] = useState(() => initial ?? { title: '', category: 'other', amount: '', date: tashkentDate(), note: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const valid = f.title.trim() && Number.isSafeInteger(Number(f.amount)) && Number(f.amount) > 0 && !!f.date;
  return (
    <Modal open onClose={onClose} title={initial ? 'Xarajatni tahrirlash' : 'Xarajat qo‘shish'} size="sm"
      footer={<><button type="button" className="btn btn--secondary" onClick={onClose}>Bekor qilish</button><button type="button" className="btn btn--primary" disabled={!valid} onClick={() => onSubmit({ ...f, title: f.title.trim(), amount: Number(f.amount) })}>Saqlash</button></>}>
      <div className="fin-form">
        <label>Nomi<input className="input" value={f.title} onChange={set('title')} placeholder="Masalan: Bino ijarasi" /></label>
        <label>Toifa<select className="input" value={f.category} onChange={set('category')}>{EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        <label>Summa (so‘m)<input className="input" type="number" min="1" step="1" value={f.amount} onChange={set('amount')} /></label>
        <label>Sana<input className="input" type="date" value={f.date} onChange={set('date')} /></label>
        <label>Izoh (ixtiyoriy)<input className="input" value={f.note ?? ''} onChange={set('note')} /></label>
      </div>
    </Modal>
  );
};

export default Finance;
