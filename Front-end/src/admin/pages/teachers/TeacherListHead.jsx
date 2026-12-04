import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';

export default function TeacherListHead({ columns, sort, onSort, headCheckbox, pageSelected, togglePage }) {
  const mobileColumns = columns.filter((column) => column.sortable && column.className !== 'col-xl');
  const DirectionIcon = sort.dir === 'asc' ? ArrowUp : ArrowDown;

  return (
    <thead role="rowgroup">
      <tr role="row">
        <th scope="col" className="data-table__check">
          <input ref={headCheckbox} type="checkbox" checked={pageSelected} onChange={togglePage} aria-label="Sahifadagi barcha ustozlarni tanlash" />
        </th>
        <th className="teacher-list__mobile-sort" colSpan={columns.length + 1}>
          <div className="teacher-list__sort-controls">
            <select className="input" aria-label="Ustozlarni saralash" value={sort.key} onChange={(event) => onSort(event.target.value)}>
              {!mobileColumns.some((column) => column.key === sort.key) && <option value={sort.key} hidden>{columns.find((column) => column.key === sort.key)?.label} bo‘yicha</option>}
              {mobileColumns.map((column) => <option key={column.key} value={column.key}>{column.label} bo‘yicha</option>)}
            </select>
            <button type="button" className="icon-btn" aria-label={sort.dir === 'asc' ? 'Kamayish tartibiga o‘tish' : 'O‘sish tartibiga o‘tish'} onClick={() => onSort(sort.key)}>
              <DirectionIcon size={16} />
            </button>
          </div>
        </th>
        {columns.map((column) => {
          const active = sort.key === column.key;
          const SortIcon = active ? DirectionIcon : ChevronsUpDown;
          return (
            <th
              key={column.key}
              scope="col"
              className={`${column.className ?? ''} ${column.align === 'right' ? 'is-right' : ''}`.trim()}
              aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
            >
              {column.sortable ? (
                <button type="button" className={active ? 'sort-btn is-active' : 'sort-btn'} onClick={() => onSort(column.key)}>
                  {column.label}<SortIcon size={13} />
                </button>
              ) : column.label}
            </th>
          );
        })}
        <th scope="col" className="data-table__actions"><span className="sr-only">Amallar</span></th>
      </tr>
    </thead>
  );
}
