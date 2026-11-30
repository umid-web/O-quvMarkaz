import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Send } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import Card from '../../components/Card';
import { apiRequest } from '../../../api/backend';
import './Analytics.scss';

const reports = { overview: 'Umumiy', employees: 'Xodimlar', teachers: 'O‘qituvchilar', groups: 'Guruhlar',
  attendance: 'Davomat', finance: 'Moliya', kpi: 'KPI', salary: 'Ish haqi' };
const periods = { day: 'Bugun', week: 'Joriy hafta', month: 'Joriy oy', year: 'Joriy yil', custom: 'Maxsus davr' };
const filters = { employee: 'Xodim', teacher: 'O‘qituvchi', group: 'Guruh', course: 'Kurs' };
const waiting = 'Ma’lumot mavjud emas';
const number = new Intl.NumberFormat('uz-UZ', { maximumFractionDigits: 2 });
function display(value, format) {
  if (value === null || value === undefined || value === '') return waiting;
  if (format === 'money') return `${number.format(value)} UZS`;
  if (format === 'percent') return `${value}%`;
  return String(value);
}
const chartConfig = { Monthly: { indices: 'all', kind: 'line' }, AttendanceTrend: { indices: [1], kind: 'line' },
  Enrollments: { indices: [1], kind: 'line' }, Teachers: { indices: [6], kind: 'bar' }, Groups: { indices: [4], kind: 'bar' } };

function Chart({ section, config }) {
  const indices = config.indices === 'all' ? section.columns.slice(1).map((_, i) => i + 1) : config.indices;
  const data = section.rows.filter((row) => indices.some((i) => Number.isFinite(row[i]))).slice(config.kind === 'bar' ? 0 : undefined,
    config.kind === 'bar' ? 12 : undefined).map((row) => ({ label: row[0], ...Object.fromEntries(indices.map((i) => [section.columns[i], row[i]])) }));
  if (!data.length) return null;
  const ChartType = config.kind === 'line' ? LineChart : BarChart;
  const colors = ['var(--chart-1, #35718e)', 'var(--chart-2, #bb7253)'];
  return <Card title={section.title} subtitle={config.kind === 'bar' && section.rows.length > 12 ? 'Birinchi 12 ta yozuv' : undefined}>
    <ResponsiveContainer width="100%" height={260}>
      <ChartType data={data} margin={{ top: 12, right: 12, left: 8, bottom: 10 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis dataKey="label" minTickGap={24} tick={{ fontSize: 11 }} />
        <YAxis width={62} tick={{ fontSize: 11 }} tickFormatter={(n) => number.format(n)} />
        <Tooltip formatter={(v, key) => display(v, section.formats[section.columns.indexOf(key)])} />
        <Legend />
        {indices.map((index, i) => config.kind === 'line'
          ? <Line key={index} dataKey={section.columns[index]} stroke={colors[i]} strokeWidth={2} dot={data.length === 1} />
          : <Bar key={index} dataKey={section.columns[index]} fill={colors[i]} radius={[4, 4, 0, 0]} />)}
      </ChartType>
    </ResponsiveContainer>
  </Card>;
}

function ReportTable({ section }) {
  const [page, setPage] = useState(0);
  const size = 30;
  const selected = section.rows.slice(page * size, (page + 1) * size);
  return <Card title={section.title} subtitle={`${section.rows.length} ta yozuv`}>
    {selected.length ? <div className="analytics__scroll"><table className="analytics__table">
      <thead><tr>{section.columns.map((name) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
      <tbody>{selected.map((row, i) => <tr key={i}>{row.map((value, j) => <td key={j}>{display(value, section.formats[j])}</td>)}</tr>)}</tbody>
    </table></div> : <p>{waiting}</p>}
    {section.rows.length > size && <div className="analytics__actions">
      <button type="button" className="btn btn--secondary" disabled={!page} onClick={() => setPage(page - 1)}>Oldingi</button>
      <span>{page + 1} / {Math.ceil(section.rows.length / size)}</span>
      <button type="button" className="btn btn--secondary" disabled={(page + 1) * size >= section.rows.length} onClick={() => setPage(page + 1)}>Keyingi</button>
    </div>}
  </Card>;
}

const initial = { type: 'overview', period: 'month', from: '', to: '', employee: '', teacher: '', group: '', course: '' };
function parameters(selection) {
  const result = selection.period === 'custom' ? { from: selection.from, to: selection.to } : { period: selection.period };
  for (const key of Object.keys(filters)) if (selection[key]) result[key] = selection[key];
  return result;
}

export default function Analytics() {
  const [draft, setDraft] = useState(initial);
  const [selection, setSelection] = useState(initial);
  const [report, setReport] = useState(null);
  const [choices, setChoices] = useState(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [telegramFormat, setTelegramFormat] = useState('pdf');
  useEffect(() => {
    const controller = new AbortController();
    apiRequest(`/analytics/${selection.type}?${new URLSearchParams(parameters(selection))}`, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setReport(data);
        setChoices({ types: data.types, options: data.options });
      })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [selection]);
  const change = (key, value) => setDraft((previous) => ({ ...previous, [key]: value }));
  async function send(format, destination) {
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest(`/reports/${format}`, { method: 'POST', responseType: destination === 'download' ? 'blob' : undefined,
        body: JSON.stringify({ ...parameters(selection), period: undefined, from: report.from, to: report.to, type: report.type, destination }) });
      if (destination === 'telegram') setNotice('Hisobot Telegramga yuborildi.');
      else {
        const url = URL.createObjectURL(result);
        const link = document.createElement('a');
        link.href = url;
        link.download = `educontrol-${report.type}-${report.from}-${report.to}.${format === 'excel' ? 'xlsx' : 'pdf'}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (err) { setError(err.message); }
    finally { setWorking(false); }
  }
  return <div className="analytics">
    <header className="page-head"><div><h1>Tahlil va eksport</h1>{report && <p>{report.title} · {report.from} — {report.to}</p>}</div>
      <Link className="btn btn--secondary" to="../reports">Hisobotlarga qaytish</Link>
    </header>
    <Card title="Filtrlar">
      <form className="analytics__filters" onSubmit={(event) => {
        event.preventDefault();
        setError(''); setNotice(''); setLoading(true); setReport(null); setSelection({ ...draft });
      }}>
        <label>Hisobot turi<select className="input" value={draft.type} onChange={(e) => change('type', e.target.value)}>
          {(choices?.types ?? ['overview']).map((key) => <option key={key} value={key}>{reports[key]}</option>)}
        </select></label>
        <label>Davr<select className="input" value={draft.period} onChange={(e) => change('period', e.target.value)}>
          {Object.entries(periods).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        {draft.period === 'custom' && <>
          <label>Boshlanish<input className="input" type="date" required value={draft.from} max={draft.to || undefined} onChange={(e) => change('from', e.target.value)} /></label>
          <label>Tugash<input className="input" type="date" required value={draft.to} min={draft.from || undefined} onChange={(e) => change('to', e.target.value)} /></label>
        </>}
        {Object.entries(filters).filter(([key]) => choices?.options[key]?.length).map(([key, label]) =>
          <label key={key}>{label}<select className="input" value={draft[key]} onChange={(e) => change(key, e.target.value)}>
            <option value="">Barchasi</option>{choices.options[key].map(([id, name]) => <option key={id} value={id}>{name || id}</option>)}
          </select></label>)}
        <button className="btn btn--primary" disabled={loading || working}>Hisobotni ko‘rish</button>
      </form>
    </Card>
    {loading && <p role="status">Hisobot yuklanmoqda…</p>}
    {error && <p className="field__error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {report?.canExport && <div className="analytics__actions">
      <button type="button" className="btn btn--secondary" disabled={working} onClick={() => send('pdf', 'download')}><Download size={16} /> PDF yuklab olish</button>
      <button type="button" className="btn btn--secondary" disabled={working} onClick={() => send('excel', 'download')}><Download size={16} /> Excel yuklab olish</button>
      {report.telegramAvailable && <>
        <select className="input" aria-label="Telegram fayl formati" value={telegramFormat} onChange={(event) => setTelegramFormat(event.target.value)}>
          <option value="pdf">PDF</option><option value="excel">Excel</option>
        </select>
        <button type="button" className="btn btn--primary" disabled={working} onClick={() => send(telegramFormat, 'telegram')}><Send size={16} /> Telegram orqali yuborish</button>
      </>}
    </div>}
    {report?.metrics.length > 0 && <dl className="analytics__metrics">
      {report.metrics.map(([label, value, format]) => <div key={label}><dt>{label}</dt><dd>{display(value, format)}</dd></div>)}
    </dl>}
    {report && <div className="analytics__charts">{report.tables.filter(({ id }) => chartConfig[id]).map((section) =>
      <Chart key={section.id} section={section} config={chartConfig[section.id]} />)}</div>}
    {report?.tables.map((section) => <ReportTable key={section.id} section={section} />)}
    {report?.notes.length > 0 && <Card title="Hisobot izohlari"><ul>{report.notes.map((note) => <li key={note}>{note}</li>)}</ul></Card>}
  </div>;
}
