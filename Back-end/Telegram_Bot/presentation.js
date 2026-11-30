import { Markup } from 'telegraf';

export function menuKeyboard(labels, placeholder, back) {
  const rows = [];
  for (let index = 0; index < labels.length; index += 2) rows.push(labels.slice(index, index + 2));
  if (back) rows.push([back]);
  const { reply_markup } = Markup.keyboard(rows).resize();
  return { reply_markup: { ...reply_markup, input_field_placeholder: placeholder } };
}

export function titledMessage(title, body, { emphasizeTotals = false } = {}) {
  const text = body ? `${title}\n\n${body}` : title;
  const entities = [{ type: 'bold', offset: 0, length: title.length }];
  if (emphasizeTotals) {
    for (const match of text.matchAll(/^(?:📤 Jami chiqim|💰 Sof foyda|📉 Sof zarar) — .+$/gm)) {
      entities.push({ type: 'bold', offset: match.index, length: match[0].length });
    }
  }
  return { text, entities };
}

export function appendMessageBlock(message, text, type) {
  if (!text) return;
  if (type) message.entities.push({ type, offset: message.text.length + 2, length: text.length });
  message.text += `\n\n${text}`;
}

export function boxedTable(columns, rows) {
  const widths = columns.map(([label, width, numeric], index) => numeric
    ? Math.max(label.length, ...rows.map((row) => String(row[index]).length)) : width);
  function cell(value, index) {
    const width = widths[index];
    const chars = [...String(value ?? '—')];
    if (chars.length > width) return `${chars.slice(0, width - 1).join('')}…`;
    const padding = ' '.repeat(width - chars.length);
    return columns[index][2] ? padding + chars.join('') : chars.join('') + padding;
  }
  const line = (row) => `│ ${columns.map((_, index) => cell(row[index], index)).join(' │ ')} │`;
  const border = (left, middle, right) => left + widths.map((width) => '─'.repeat(width + 2)).join(middle) + right;
  return [border('┌', '┬', '┐'), line(columns.map(([label]) => label)), border('├', '┼', '┤'),
    ...rows.map(line), border('└', '┴', '┘')].join('\n');
}
