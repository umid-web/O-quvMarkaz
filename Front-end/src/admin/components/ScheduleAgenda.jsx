import './ScheduleAgenda.scss';

const shortWeekday = new Intl.DateTimeFormat('uz-UZ', { weekday: 'short' });
const fullDate = new Intl.DateTimeFormat('uz-UZ', { weekday: 'long', day: 'numeric', month: 'long' });

export default function ScheduleAgenda({ dates, day, onDayChange, lessons, renderLesson }) {
  const selected = dates.find((date) => date.getDay() === day) ?? dates[0];
  const visibleLessons = lessons.filter((lesson) => lesson.day === selected.getDay());

  return (
    <section className="schedule-agenda" aria-label="Darslarning kunlik jadvali">
      <div className="schedule-agenda__days" style={{ '--agenda-days': dates.length }}>
        {dates.map((date) => (
          <button
            key={date.getDay()}
            type="button"
            aria-label={fullDate.format(date)}
            aria-pressed={date === selected}
            onClick={() => onDayChange(date.getDay())}
          >
            <span>{shortWeekday.format(date)}</span>
            <strong>{date.getDate()}</strong>
          </button>
        ))}
      </div>
      <h3 className="schedule-agenda__heading">{fullDate.format(selected)}</h3>
      {visibleLessons.length > 0 ? (
        <ul className="schedule-agenda__lessons">
          {visibleLessons.map((lesson) => <li key={lesson.code}>{renderLesson(lesson)}</li>)}
        </ul>
      ) : (
        <p className="schedule-agenda__empty">Bu kunda dars topilmadi.</p>
      )}
    </section>
  );
}
