import { can } from '../permissions.js';
import { canReadDebts } from '../reports.js';
import { fail } from '../http.js';
import { normalizeCourseText } from '../../Front-end/src/admin/pages/courses/courseMatching.js';
import { canReadFinance, canReadNet, financeData, financeListTable, financeSummaryTable, formatFinance, periods, shortField, uzs, visibleRows } from './finance.js';
import { boxedTable } from './presentation.js';
import { canSearch, largestGroupRecord, parseSearch } from './search.js';

export const aiUnavailable = 'Bu savol uchun AI Assistant hozir mavjud emas. Moliya hisobotlari va Smart Search ishlaydi.';
const quickQuestions = new Map([
  ['💳 Bugungi tushum', { action: 'income', period: 'day' }],
  ['🧾 Bugungi xarajat', { action: 'expenses', period: 'day' }],
  ['💰 Oylik sof foyda', { action: 'net', period: 'month' }],
  ['⚠️ O‘quvchilar jami qarzi', { action: 'debt', period: 'month' }],
  ['📊 Oylik moliya', { action: 'summary', period: 'month' }],
  ['📈 O‘tgan oy bilan taqqoslash', { action: 'compare', period: 'month' }],
  ['👥 Faol o‘quvchilar soni', { action: 'activeStudents', period: 'day' }],
  ['🏫 Eng ko‘p o‘quvchili guruh', { action: 'largestGroup', period: 'day' }],
]);

export function assistantQuestionLabels(account) {
  const allowed = assistantTools(account);
  return [...quickQuestions].filter(([, plan]) => allowed.includes(plan.action)).map(([label]) => label);
}

export const assistantQuestion = (text) => quickQuestions.get(text);
const unclear = 'Bu savolga javob topilmadi. Tushum, xarajat, qarzdorlik yoki faol o‘quvchilar haqida so‘rang.';
const notes = {
  income: 'Tushum tanlangan davrda qabul qilingan to‘lovlar yig‘indisidir.',
  expenses: 'Xarajat tanlangan davrda qayd qilingan chiqimlar yig‘indisidir.',
  payroll: 'Ish haqi chiqimiga to‘langan maosh va avanslar kiradi.',
  outflow: 'Jami chiqim xarajatlar jurnalidagi yozuvlar va ish haqi to‘lovlaridan iborat.',
  net: 'Sof foyda tushumdan jami chiqim ayirilganda hosil bo‘ladi.',
  debt: 'Qarzdorlik to‘lov daftari asosida hisoblanadi. Avans qoldig‘i alohida ko‘rsatiladi.',
  comparison: 'Farq joriy davr qiymatidan oldingi davr qiymatini ayirish orqali hisoblangan.',
  none: '',
};

export function assistantTools(account) {
  const actions = [];
  if (canReadFinance(account)) {
    const payments = can(account, 'payments', 'view');
    const expenses = can(account, 'expenses', 'view');
    if (payments) actions.push('income', 'topCourse', 'group');
    if (expenses) actions.push('expenses');
    if (canReadNet(account)) actions.push('net');
    if (payments || expenses) actions.push('summary', 'compare');
    if (canReadDebts(account)) actions.push('debt');
  }
  if (canSearch(account, 'students')) {
    actions.push('activeStudents');
    if (canSearch(account, 'groups')) actions.push('largestGroup');
  }
  return actions;
}

export function localQuestion(question) {
  const text = normalizeCourseText(question).replace(/'/g, '');
  const period = /\boxirgi\s+7\s*kun/.test(text) ? 'last7'
    : /\bbugun/.test(text) ? 'day' : /\bhafta/.test(text) ? 'week' : /\byil/.test(text) ? 'year'
      : /\botgan oy/.test(text) ? 'previousMonth' : 'month';
  if (/\beng kop\b.*oquvchi.*guruh|guruh.*eng kop\b.*oquvchi/.test(text)) return { action: 'largestGroup', period };
  if (/faol.*oquvchi.*(?:son|nechta)|nechta.*faol.*oquvchi/.test(text)) return { action: 'activeStudents', period };
  if (/taqqosla|solishtir|nisbatan|oshganmi|kamayganmi/.test(text)
      && /tushum|xarajat|daromad|moliya|foyda|oy/.test(text)) return { action: 'compare', period: period === 'previousMonth' ? 'month' : period };
  if (/\b(?:jami|qancha)\b.*qarz|qarz.*\bqancha\b/.test(text)) return { action: 'debt', period };
  if (/kurs.*(?:eng kop|koproq|daromad|tushum)|(?:tushum|daromad).*kurs.*boyicha/.test(text)) return { action: 'topCourse', period };
  if (/guruh.*boyicha.*(?:tushum|daromad)/.test(text)) return { action: 'group', period };
  if (/\bsof\s+(?:foyda|natija)|moliya.*(?:xulosa|holat)/.test(text)) return { action: /sof/.test(text) ? 'net' : 'summary', period };
  if (/xarajat|chiqim/.test(text)) return { action: 'expenses', period };
  if (/tushum|pul tushdi|pul tushgan|daromad/.test(text)) return { action: 'income', period };
  return null;
}

export function runAssistantTool(account, plan, now = new Date()) {
  if (!plan || !periods.includes(plan.period) || !assistantTools(account).includes(plan.action)) {
    throw fail(403, 'forbidden', 'Bu ma’lumotni ko‘rish huquqi yo‘q.');
  }
  if (plan.action === 'activeStudents') {
    const count = visibleRows(account, 'students').filter(({ status }) => status === 'active').length;
    return { text: `Faol o‘quvchilar — ${count} ta`, emphasis: [], report: {
      table: boxedTable([['Ko‘rsatkich', 18], ['Soni', 4, true]], [['Faol o‘quvchilar', count]]),
    } };
  }
  if (plan.action === 'largestGroup') {
    const top = largestGroupRecord(account);
    if (!top) return { text: 'Faol o‘quvchili guruh topilmadi.', emphasis: [] };
    return { text: `Eng ko‘p faol o‘quvchili guruh — ${shortField(top[0])} · ${top[1]} ta`, emphasis: [], report: {
      table: boxedTable([['Guruh', 18], ['Faol o‘quvchilar', 16, true]], [[shortField(top[0]), top[1]]]),
    } };
  }
  if (plan.action === 'topCourse') {
    const data = financeData(account, 'course', plan.period, now);
    const [top] = data.list;
    return { text: top ? `Eng ko‘p tushum keltirgan kurs — ${shortField(top[0])} · ${uzs(top[1])}\n${formatFinance('course', data)}`
      : formatFinance('course', data), emphasis: [], report: financeListTable('course', data) };
  }
  const data = financeData(account, plan.action, plan.period, now);
  return { text: formatFinance(plan.action, data), report: data.list ? financeListTable(plan.action, data) : financeSummaryTable(plan.action, data), emphasis: [
    ...Object.keys(data.values ?? {}), ...(plan.action === 'debt' ? ['debt'] : []), ...(data.previous ? ['comparison'] : []),
  ] };
}

async function select({ key, model, fetchRequest, signal }, name, instructions, input, fields) {
  const response = await fetchRequest('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(4_000), ...(signal ? [signal] : [])]),
    body: JSON.stringify({
      model, instructions, input, store: false, max_output_tokens: 250,
      text: { format: { type: 'json_schema', name, strict: true, schema: {
        type: 'object', additionalProperties: false, required: Object.keys(fields),
        properties: Object.fromEntries(Object.entries(fields).map(([field, values]) => [field, { type: 'string', enum: values }])),
      } } },
    }),
  });
  if (!response.ok) throw new Error('AI HTTP error');
  const payload = await response.json();
  const output = payload.output?.filter((item) => item.type === 'message')
    .flatMap((message) => message.content ?? []).filter((item) => item.type === 'output_text').map((item) => item.text).join('');
  const value = JSON.parse(output);
  if (!value || Object.keys(value).length !== Object.keys(fields).length
    || !Object.entries(fields).every(([field, values]) => values.includes(value[field]))) throw new Error('Invalid AI selection');
  return value;
}

export async function answerAI(question, currentAccount, { key = process.env.OPENAI_API_KEY?.trim(),
  model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini', fetchRequest = fetch, signal,
  formatResult = (result, note) => note ? `${result.text}\n${note}` : result.text } = {}) {
  if (typeof question !== 'string' || !question.trim() || question.length > 400) return 'Savolni 1–400 belgi oralig‘ida yozing.';
  const initial = currentAccount();
  const actions = initial ? assistantTools(initial) : [];
  if (!actions.length) throw fail(403, 'forbidden', 'AI Assistant orqali ma’lumot olish huquqi yo‘q.');
  const config = { key, model, fetchRequest, signal };
  let plan = localQuestion(question);
  if (!plan) {
    if (parseSearch(question)) return 'Shaxsiy yoki alohida yozuvlar uchun Smart Search menyusidan foydalaning.';
    if (!key) return aiUnavailable;
    const cleanQuestion = question.replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
      .replace(/\+?\d[\d\s()-]{6,}\d/g, '[telefon]');
    try {
      plan = await select(config, 'educontrol_tool',
        'O‘zbekcha savolni faqat ko‘rsatilgan o‘qish amallaridan biriga yo‘naltir. Agar savol aloqasiz, tushunarsiz, shaxsiy yozuv, ish haqi yoki yozish amali haqida bo‘lsa, unsupported tanla. day bugun, week joriy hafta, month joriy oy, year joriy yil, last7 oxirgi yetti kun, previousMonth to‘liq o‘tgan oy.',
        cleanQuestion, { action: [...actions, 'unsupported'], period: periods });
    } catch {
      return 'AI Assistant bilan aloqa vaqtincha mavjud emas. Moliya yoki Smart Search menyusidan foydalaning.';
    }
  }
  if (plan.action === 'unsupported') return unclear;
  const run = () => {
    const account = currentAccount();
    if (!account || account.id !== initial.id) throw fail(403, 'forbidden', 'Bog‘langan akkaunt o‘zgargan.');
    return runAssistantTool(account, plan);
  };
  const result = run();
  if (!key || !result.emphasis.length) return formatResult(result);
  let focus;
  try {
    ({ focus } = await select(config, 'educontrol_explanation',
      'Hisobotga mos bitta qisqa o‘zbekcha tushuntirish turini tanla. income tushum, expenses jurnaldagi xarajat, payroll to‘langan ish haqi, outflow jami chiqim, net sof foyda, debt qarzdorlik va avans, comparison davrlar farqi, none izohsiz.',
      JSON.stringify({ action: plan.action, available: result.emphasis }), { focus: [...result.emphasis, 'none'] }));
  } catch {
    // The verified backend result is still available when OpenAI is offline.
  }
  const refreshed = run();
  return formatResult(refreshed, refreshed.emphasis.includes(focus) ? notes[focus] : undefined);
}
