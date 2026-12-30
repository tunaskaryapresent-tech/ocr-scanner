export type HolidayArtKind =
  | 'fireworks'
  | 'lantern'
  | 'ketupat'
  | 'crescent'
  | 'night'
  | 'sunrise'
  | 'lotus'
  | 'flags'
  | 'tree';

export interface Holiday {
  /** First and last day of the greeting, YYYY-MM-DD */
  from: string;
  to: string;
  art: HolidayArtKind;
  title: string;
  wish: string;
}

/**
 * Holidays that move every year, from the joint decree (SKB 3 Menteri) for 2027.
 * Add the next year when the government publishes it, usually in September or October.
 */
const MOVING_HOLIDAYS: Holiday[] = [
  {
    from: '2027-01-05',
    to: '2027-01-05',
    art: 'crescent',
    title: 'Selamat Memperingati Isra Mikraj',
    wish: 'Semoga hari ini membawa kedamaian untuk Anda dan keluarga.',
  },
  {
    from: '2027-02-05',
    to: '2027-02-07',
    art: 'lantern',
    title: 'Selamat Tahun Baru Imlek 2578',
    wish: 'Semoga tahun ini penuh rezeki, kesehatan, dan kebahagiaan.',
  },
  {
    from: '2027-03-07',
    to: '2027-03-08',
    art: 'night',
    title: 'Selamat Hari Suci Nyepi',
    wish: 'Selamat Tahun Baru Saka 1949. Semoga damai menyertai Anda.',
  },
  {
    from: '2027-03-09',
    to: '2027-03-15',
    art: 'ketupat',
    title: 'Selamat Idul Fitri 1448 H',
    wish: 'Mohon maaf lahir dan batin dari kami di KlikDo.',
  },
  {
    from: '2027-03-28',
    to: '2027-03-28',
    art: 'sunrise',
    title: 'Selamat Hari Paskah',
    wish: 'Semoga damai dan harapan baru menyertai Anda.',
  },
  {
    from: '2027-05-16',
    to: '2027-05-18',
    art: 'crescent',
    title: 'Selamat Idul Adha 1448 H',
    wish: 'Semoga ibadah dan kurban Anda membawa berkah.',
  },
  {
    from: '2027-05-19',
    to: '2027-05-20',
    art: 'lotus',
    title: 'Selamat Hari Raya Waisak 2571',
    wish: 'Semoga semua makhluk hidup berbahagia.',
  },
  {
    from: '2027-06-05',
    to: '2027-06-06',
    art: 'crescent',
    title: 'Selamat Tahun Baru Islam 1449 H',
    wish: 'Semoga tahun yang baru membawa kebaikan dan berkah.',
  },
  {
    from: '2027-08-14',
    to: '2027-08-15',
    art: 'crescent',
    title: 'Selamat Memperingati Maulid Nabi',
    wish: 'Semoga hari ini membawa kedamaian untuk Anda dan keluarga.',
  },
];

function fixedHolidays(year: number): Holiday[] {
  const newYear = (y: number): Holiday => ({
    from: `${y - 1}-12-31`,
    to: `${y}-01-03`,
    art: 'fireworks',
    title: `Selamat Tahun Baru ${y}`,
    wish: 'Semoga tahun ini pekerjaan Anda makin lancar dan rapi.',
  });
  return [
    newYear(year),
    newYear(year + 1),
    {
      from: `${year}-08-16`,
      to: `${year}-08-18`,
      art: 'flags',
      title: `Dirgahayu Indonesia ke-${year - 1945}`,
      wish: 'Selamat Hari Kemerdekaan Republik Indonesia. Merdeka!',
    },
    {
      from: `${year}-12-24`,
      to: `${year}-12-26`,
      art: 'tree',
      title: 'Selamat Hari Natal',
      wish: 'Semoga damai Natal menyertai Anda dan keluarga.',
    },
  ];
}

/** The holiday to greet on this day, by the date on the user's device */
export function findHoliday(date: Date): Holiday | null {
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return (
    [...MOVING_HOLIDAYS, ...fixedHolidays(date.getFullYear())].find(
      (h) => h.from <= today && today <= h.to,
    ) ?? null
  );
}
