# EduControl AI

Telegramda BotFather orqali bot yarating va nomini **EduControl AI** qilib belgilang. Bot tokenini faqat serverdagi `Back-end/.env` fayliga kiriting. Fayl mavjud bo‘lmasa, `Back-end/.env.example` dan nusxa oling.

| O‘zgaruvchi | Qiymat |
|---|---|
| `TELEGRAM_BOT_TOKEN` | BotFather bergan token. Bo‘sh qiymatda bot o‘chiq. |
| `TELEGRAM_BOT_ENABLED` | `true` (standart) yoki `false`. |
| `TELEGRAM_BOT_USERNAME` | Sozlamalar → Telegram bot bo‘limida bot havolasini chiqarish uchun ixtiyoriy username. Boshidagi `@` belgisi ixtiyoriy. |
| `TELEGRAM_BINDING_CODE_TTL` | Kod amal qilish muddati. Standart 300 soniya, oraliq 30–900 soniya. |
| `TELEGRAM_BINDING_MAX_ATTEMPTS` | Bitta Telegram ID uchun 15 daqiqadagi muvaffaqiyatsiz urinishlar soni. Standart 5, oraliq 1–20. |

Loyiha ildizidan serverni `npm run api` (yoki `npm start`) bilan, frontendni boshqa terminalda `npm run dev` bilan ishga tushiring. EduControl Pro akkauntiga kiring, **Sozlamalar → Telegram bot** bo‘limidan kod oling va botning shaxsiy chatiga yuboring. Keyin sahifadagi **Holatni yangilash** tugmasini bosing.

Bot Telegraf bilan yangilanishlarni boshqaradi va Telegram API’dan long polling orqali oladi. Bu usul ochiq kiruvchi HTTPS manzilini talab qilmaydi. Bitta tokenni faqat bitta backend nusxasida yoqing. Bir jarayonda polling bir marta ishga tushadi. Telegram `409` qaytarsa polling to‘xtaydi. Agar token avval webhook orqali ishlatilgan bo‘lsa, eski webhookni olib tashlang. Telegram bilan aloqa xatosida mavjud API ishlashda davom etadi.

Bitta EduControl akkaunti bitta Telegram ID bilan bog‘lanadi. Boshqa IDga o‘tish uchun avval brauzerdagi **Telegramni uzish** tugmasini bosing. Yangi kod avvalgisini bekor qiladi. Bog‘lash kodini faqat uni chiqargan veb-sessiya amal qilayotganda ishlatish mumkin. Muvaffaqiyatli bog‘lanish keyingi veb-sessiyalardan mustaqil ishlaydi. Akkaunt nofaol bo‘lsa yoki parol xeshi o‘zgarsa, bog‘lanish bekor qilinadi. Bot har bir so‘rovda akkaunt holati va ruxsatlarini qayta tekshiradi.

| Endpoint | Vazifasi |
|---|---|
| `GET /api/telegram` | Joriy akkaunt holati va sozlangan bot havolasi |
| `POST /api/telegram/code` | JSON `{}` bilan yangi kod va tugash vaqtini olish |
| `DELETE /api/telegram` | JSON `{}` bilan bog‘lanish va joriy kodni bekor qilish |

`telegram-binding-v1` migratsiyasi ishga tushishda `telegram_links`, `telegram_binding_codes` va `telegram_binding_attempts` jadvallarini yaratadi. Bog‘lash kodi SHA-256 xeshi sifatida saqlanadi.

## Moliya va Smart Search

- **💰 Moliya** menyusida kunlik, haftalik, oylik va yillik hisobotlar chiqadi. Xarajatlar bo‘limida davrni tugma orqali tanlash mumkin. Boshqa hisobotlar tugmada joriy oyga ochiladi. Davrni buyruq orqali ham tanlang, masalan, `/finance history previousMonth`, `/finance group year` yoki `/finance compare week`.
- Davrlar Toshkent vaqti bo‘yicha hisoblanadi. Hafta dushanbadan boshlanadi. `last7` bugunni o‘z ichiga oladi. Taqqoslash oldingi davrning mos kunlari bilan bajariladi. Qarzdorlik va avans joriy holat bo‘yicha to‘lov daftaridan hisoblanadi. Kurs va guruh tushumida avval to‘lov paytida saqlangan kurs yoki guruh olinadi. Eski yozuvda u bo‘sh bo‘lsa, ko‘rish huquqi mavjud o‘quvchi yozuvidagi qiymat ishlatiladi.
- **🔎 Smart Search** ism, familiya, telefon raqami, guruh yoki kurs nomi bo‘yicha ishlaydi. Masalan, `/search Aliyev`, `/search payments IELTS-1`, “IELTS guruhlarini ko‘rsat” yoki “Qarzdor o‘quvchilarni ko‘rsat”. Natijalar akkauntning joriy ruxsatlari va yozuvlar doirasi bo‘yicha cheklanadi.
- **Sof foyda** (`/finance net month`) tushumdan xarajatlar jurnalidagi chiqimlar va ish haqi bo‘limida to‘langan deb qayd qilingan maosh hamda avanslarni ayiradi. Har bir operatsiya pul o‘tgan sanaga ko‘ra hisoblanadi. Bu natija tushum, xarajatlar va barcha xodimlarning ish haqini ko‘rish ruxsati bo‘lgan akkauntlarda chiqadi.

## AI Assistant

`Back-end/.env` fayliga `OPENAI_API_KEY` kiriting. Standart model `gpt-4o-mini`. Uni `OPENAI_MODEL` orqali Structured Outputs’ni qo‘llaydigan modelga almashtirish mumkin. Backendni qayta ishga tushiring va botga `/ask Menga moliyaviy holat bo‘yicha qisqacha xulosa ber` kabi savol yuboring.

AI ruxsat etilgan amal, davr va qisqa izoh turini tanlaydi. Hisob-kitoblar, raqamlar va javob shakli backend tomonidan boshqariladi. OpenAI’ga baza yozuvlari yoki hisobotdagi summalar uzatilmaydi. Tasniflash zarur bo‘lsa, `/ask` savolining matni yuborilishi mumkin. Shaxsiy ma’lumotlarni Smart Search orqali qidiring. Kalit bo‘lmasa, Moliya, Smart Search va bot taniydigan oddiy o‘zbekcha savollar ishlashda davom etadi.

Sinovlar uchun loyiha ildizidan `npm run test:api`, `npm run lint` va `npm run build` buyruqlarini bajaring.

## Smart Alerts va Daily Summary

Botda `/alerts` joriy ruxsatlarga mos kategoriyalarni ko‘rsatadi. Masalan, `/alerts payments off` to‘lov xabarlarini o‘chiradi, `/alerts daily on` esa kunlik hisobotni yoqadi. Ruxsat etilgan kategoriyalar standart holatda yoqilgan. Tizim ogohlantirishlari tizim egasi va faoliyatni ko‘rish ruxsati bor adminlarga yuboriladi. Ularni shaxsiy sozlamadan o‘chirib bo‘lmaydi.

`telegram-notifications-v1` migratsiyasi hodisalar, yetkazish navbati, shaxsiy sozlamalar, qarzdorlik suratlari va scheduler holatini SQLite’da saqlaydi. Qayd qilinadigan hodisalar `student_created`, `student_group_assigned`, `group_created`, `payment_created`, `expense_created`, `staff_created`, `staff_changed`, `teacher_group_added`, `teacher_group_removed`, `salary_changed`, `debt_warning`, `system` va `daily_summary`.

Biznes hodisalari tranzaksiyada saqlanadi. Navbat qabul qiluvchini akkaunt va Telegram bog‘lanishi bo‘yicha belgilaydi. Yuborish oldidan amaldagi ruxsatlar va yozuvlar doirasi qayta tekshiriladi. O‘chirilgan yoki ko‘rish ruxsati yo‘q yozuvlar o‘tkazib yuboriladi. Ish haqi va bonus bildirishnomasida o‘zgarish haqida qisqa xabar beriladi, tafsilotlarni EduControl Pro’da ko‘rish mumkin.

Kunlik hisobotda sana, faol va yangi o‘quvchi va guruhlar, muhim hodisalar, tushum, xarajat, sof natija, to‘lovlar soni, qarzdorlik va kechagi ko‘rsatkichlar bilan taqqoslash tegishli ruxsatlarga qarab chiqadi. Kechagi qarzdorlik so‘nggi saqlangan kunlik suratdan olinadi. Surat mavjud bo‘lmasa bu holat hisobotda ko‘rsatiladi. Oldingi qiymat nol bo‘lsa foiz chiqarilmaydi.

Scheduler **Asia/Tashkent** bo‘yicha har kuni belgilangan vaqtda ishga tushadi. Server shu kun ichida qayta yoqilsa, o‘sha kun uchun hali navbatga olinmagan kunlik hisobot va ertangi dars jadvali jo‘natiladi. O‘tib ketgan kunlarning hisobotlari yuborilmaydi. Haftalik, oylik va yillik hisobotlarga umumiy davr hisoblash va formatlash funksiyalari tayyor, hozir faqat kunlik hisobot yuborish faol.

Ertangi dars jadvali har kuni Toshkent vaqti bilan 23:00 da yuboriladi. O‘qituvchiga faqat biriktirilgan guruhlarining darslari, admin va reception akkauntlariga esa to‘liq jadval boradi. Jadval vaqti `TELEGRAM_SCHEDULE_TIME` bilan o‘zgartirilishi mumkin.

Hodisa va qabul qiluvchi juftligi navbatda yagona yozuvga ega. Vaqtinchalik rad etishlar chegaralangan miqdorda qayta uriniladi, Telegram `429` qaytarsa yuborish uning `retry_after` vaqtigacha to‘xtaydi. Telegram xabarni qabul qilgan-qilmagani noma’lum bo‘lib qolsa, masalan javobni kutish vaqti tugasa yoki worker yuborish paytida to‘xtasa, yozuv `failed` va `unknown_outcome` holatiga o‘tadi. Bu holatda avtomatik takroriy jo‘natish bo‘lmaydi.

| `Back-end/.env` o‘zgaruvchisi | Standart qiymat |
|---|---|
| `TELEGRAM_ALERTS_ENABLED` | `true`, biznes va qarzdorlik xabarlari |
| `TELEGRAM_DAILY_SUMMARY_ENABLED` | `true`, kunlik hisobot |
| `TELEGRAM_SUMMARY_TIME` | `22:00`, Toshkent vaqti |
| `TELEGRAM_SCHEDULE_TIME` | `23:00`, ertangi dars jadvali |
| `TELEGRAM_NOTIFICATION_TICK_SECONDS` | `5`, navbat tekshiruvlari orasidagi vaqt |
| `TELEGRAM_NOTIFICATION_MAX_ATTEMPTS` | `5`, dastlabki yuborish bilan birga |
| `TELEGRAM_NOTIFICATION_RETRY_SECONDS` | `30`, qayta yuborishgacha minimal vaqt |
| `TELEGRAM_NOTIFICATION_RETENTION_DAYS` | `90`, hodisalar va qarzdorlik suratlarini saqlash |
| `TELEGRAM_DEBT_SCAN_MINUTES` | `5`, qarzdorlikni tekshirish davri |
| `TELEGRAM_DEBT_THRESHOLD_UZS` | `500000`, qarz undan oshganda ogohlantirish |
| `TELEGRAM_DEBT_INCREASE_UZS` | `100000`, oldingi suratga nisbatan minimal o‘sish |
| `TELEGRAM_DEBT_OVERDUE_DAYS` | `30`, eng eski yopilmagan davr boshlanganidan o‘tgan kun |
| `TELEGRAM_DEBT_REPEAT_HOURS` | `168`, bir sabab qayta bildirilishigacha minimal vaqt |

## Staff Analytics va PDF/Excel eksport

EduControl Pro’da **Hisobotlar → Tahlil va eksport** sahifasini oching. Hisobot turi, davr, xodim, o‘qituvchi, guruh yoki kursni tanlang. PDF va Excel fayllarini yuklab olish yoki bog‘langan Telegram akkauntiga yuborish mumkin. Umumiy eksport ruxsat etilgan bo‘limlarni yig‘adi. Ish haqi alohida hisobotda ochiladi.

| Telegram buyrug‘i | Vazifasi |
|---|---|
| `/staffreport week` | Xodimlar statistikasi |
| `/teacherreport month` | O‘qituvchilar taqqoslanishi |
| `/kpireport year` | Guruhlar KPI ko‘rsatkichlari |
| `/financereport day` | Moliyaviy natijalar |
| `/export pdf teachers month` | PDF hujjat |
| `/export excel finance 2025-11-01 2025-11-28` | Excel hujjat |

Eksport turlari `overview`, `employees`, `teachers`, `groups`, `attendance`, `finance`, `kpi` va `salary`. Odatdagi davr joriy oy. `day`, `week`, `month`, `year` yoki maxsus sana oralig‘i ishlaydi. Oraliq 366 kungacha, yakuniy sana Toshkent vaqti bo‘yicha bugundan kech bo‘lmasligi kerak. Eksport uchun limit 2 000 qator va 15 MiB. Fayllar xotirada yaratiladi. Bir vaqtda ikki eksport bajarilishi mumkin.

| API | Parametrlar |
|---|---|
| `GET /api/analytics/{type}` | `period` yoki `from` va `to`, ixtiyoriy `employee`, `teacher`, `group`, `course` |
| `POST /api/reports/pdf` | JSON tanasida `type`, yuqoridagi filtrlar, ixtiyoriy `destination` |
| `POST /api/reports/excel` | Xuddi shu parametrlar. `destination` qiymati `download` yoki `telegram`. |

Server `reports.view`, eksport uchun `reports.export` va har bir bo‘limning mavjud ko‘rish ruxsatlarini tekshiradi. Ish haqi hisobotida `salaries.view` va avvalgi ish haqi maxfiylik doirasi qo‘llanadi. Telegram faqat shaxsiy chatga va jo‘natishdan oldin faol bog‘lanish tekshirilgach yuboradi. Ko‘rish va muvaffaqiyatli eksport amallari auditga yoziladi.

### Hisoblash qoidalari

- **Davomat** — kelgan belgilar soni ÷ kelgan va kelmagan belgilar yig‘indisi × 100. Bekor qilingan darslar va belgilanmagan holatlar hisobga kirmaydi.
- **Dars bajarilishi** — joriy jadvaldagi vaqti tugagan darslar orasidan o‘tilgani tasdiqlangan darslar soni ÷ shu jadvaldagi vaqti tugagan darslar soni × 100. Jadval yoki tasdiqlangan yozuvlar yetarli bo‘lmasa, ko‘rsatkich chiqmaydi. O‘qituvchi kesimi joriy guruh biriktirishlariga asoslanadi.
- **Davrlar farqi** — tanlangan davr natijasi minus undan oldingi, bir xil uzunlikdagi davr natijasi. Davomat farqi foiz punktlarda ifodalanadi.
- **Yangi o‘quvchilar** — tanlangan davrda qayd etilgan ro‘yxatga olishlar. O‘quvchilar sonining tarixiy suratlari, o‘zlashtirish baholari, guruh biriktirish tarixi va ishdan ketish sanasi saqlanmagani uchun ularga bog‘liq KPIlar hisoblanmaydi.
- **Moliya** — amaldagi moliyaviy hisobot, to‘lov daftari va ish haqi hisoblariga tayanadi. Qarzdorlik hisobot yaratilgan kundagi holatni ko‘rsatadi. Xodim, guruh yoki kurs filtrida markazga umumiy yozilgan xarajatlar chiqarilmaydi. Ish haqi tanlangan davrga tegishli to‘liq oylar bo‘yicha hisoblanadi.
