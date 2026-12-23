/**
 * Word lists for the local rule-based command parser (English, Bangla script, Banglish).
 * Matching is case-insensitive and Unicode-aware. Bangla terms may carry suffixes
 * (খরচটা, খরচের), Latin terms may not.
 */
export const LETTER = '\\p{L}\\p{M}\\p{N}';
const BANGLA = /[ঀ-৿]/;
export const escapeRe = (s: string) => s.normalize('NFC').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Regex source matching any of `words` as a whole word. Bangla words only also match with
 * trailing suffixes (খরচটা, খরচের) when `prefix` is true, or one of the endings it names; filler/date/currency words are strict
 * so that e.g. the filler "কর" can never match inside "করার".
 */
export function alt(words: string[], prefix: boolean | string = false): string {
  const any = (ws: string[]) => `(?:${ws.sort((a, b) => b.length - a.length).map((w) => escapeRe(w).replace(/ /g, '\\s+')).join('|')})`;
  // One word end per list, not per word: each one adds to the time the app takes to start.
  const end = `(?![${LETTER}])`;
  const bangla = prefix ? words.filter((w) => BANGLA.test(w)) : [], others = prefix ? words.filter((w) => !BANGLA.test(w)) : [...words];
  const parts = [
    ...(others.length ? [`${any(others)}${end}`] : []),
    ...(bangla.length ? [`${any(bangla)}${typeof prefix === 'string' ? `${prefix.normalize('NFC')}${end}` : `[${LETTER}]*`}`] : []),
  ];
  return `(?<![${LETTER}])(?:${parts.join('|')})`;
}
export const rx = (words: string[], prefix: boolean | string = false, flags = 'iu') => new RegExp(alt(words, prefix), flags);
export const rxAll = (words: string[], prefix = false) => rx(words, prefix, 'giu');

export const REMINDER_WORDS = [
  'remind me', 'reminder', 'remind', "don't let me forget", 'dont let me forget', 'do not let me forget', 'রিমাইন্ডার', 'মনে করিয়ে দাও', 'মনে করিয়ে দিও', 'মনে করিয়ে দিন', 'মনে করিয়ে',
  'mone koriye dao', 'mone koriye dio', 'mone koriye din', 'mone koriye', 'mone korie dao', 'mone korie',
  'মনে করায় দি', 'মনে করাই দি', 'মনে করাইয়া দি', 'মনে করাইও', 'মনে করাইবা', 'mone koray dio', 'mone koraiya dio', 'mone koraio',
];
export const EXPENSE_WORDS = [
  'expenses', 'expense', 'expenditure', 'spending', 'spent', 'spend', 'bought', 'paid',
  'খরচ', 'ব্যয়', 'khoroch', 'khorcho', 'khorch', 'kharach', 'khoros',
  'কিনলাম', 'কিনেছি', 'কিনছি', 'কিনসি', 'kinlam', 'kinechi', 'kinchi', 'kinsi',
];
/** "bill 500 taka dite hobe" is still to be paid. */
export const STILL_TO_PAY_WORDS = [
  'have to', 'has to', 'need to', 'must', 'will', 'should', 'going to', 'gonna', 'due', 'pending',
  'dite hobe', 'dite hbe', 'korte hobe', 'kinte hobe', 'lagbe', 'dibo', 'debo', 'baki',
  'দিতে হবে', 'করতে হবে', 'কিনতে হবে', 'লাগবে', 'দিব', 'দিবো', 'দেব', 'দেবো', 'বাকি',
];
/** With one of these "কাল" is not clearly yesterday, even in an expense. */
export const AHEAD_WORDS = [
  ...STILL_TO_PAY_WORDS, 'want to', 'plan to', 'korbo', 'kinbo', 'khabo', 'jabo', 'anbo', 'nebo', 'nibo', 'hobe',
  'করব', 'করবো', 'কিনব', 'কিনবো', 'খাব', 'খাবো', 'যাব', 'যাবো', 'আনব', 'আনবো', 'নেব', 'নেবো', 'নিব', 'নিবো', 'পাঠাব', 'পাঠাবো', 'হবে',
];
export const TASK_WORDS = [
  'add to do', 'add a to do', 'new to do', 'to do list', 'to-do', 'todo', 'task', 'kaaj', 'kaj',
  'টাস্ক', 'টুডু', 'টু ডু', 'টু ডু লিস্ট', 'টু ডু লিস্টে রাখ', 'কাজ',
];
export const GAVE_WORDS = ['dilam', 'diyechi', 'disi', 'দিলাম', 'দিয়েছি', 'দিছি', 'দিসি'];
/** These say that money went out, but only next to a price: "medicine took 310", "ওষুধে ৪০ দিলাম". */
export const PRICE_VERBS = [
  ...GAVE_WORDS,
  'took', 'cost', 'costs', 'gone', 'spended', 'came to', 'put down',
  'gese', 'geche', 'gelo', 'laglo', 'lagse', 'legeche',
  'গেছে', 'গেসে', 'গেল', 'গেলো', 'লাগলো', 'লাগল', 'লাগছে', 'লেগেছে',
];
/** "log 500 for lunch": it does not say if the money is already spent. */
export const NOTE_VERBS = ['log', 'note', 'record'];

/** Command filler removed from the description (never from the middle of a sentence's content words). */
export const FILLER_WORDS = [
  'please', 'pls', 'plz', 'kindly', 'add', 'create', 'new', 'record', 'log', 'save',
  'যোগ', 'যুক্ত', 'করো', 'করুন', 'কর', 'দাও', 'দিও', 'দিন', 'লিখে রাখো',
  'jog', 'joggo', 'koro', 'korun', 'kor', 'dao', 'dio', 'din', 'likhe rakho',
  'করেছি', 'করলাম', 'korechi', 'korlam',
];

/** Stripped only from the start/end of the remaining description. */
export const EDGE_STOPWORDS = new Set([
  'a', 'an', 'the', 'to', 'for', 'on', 'of', 'me', 'i', 'my', 'by', 'till', 'until', 'ami', 'আমি', 'about', 'that', 'at', 'in', 'and', 'with', 'is', 'was',
  'jonno', 'jonyo', 'er', 'e', 'te', 'ke', 'ekta', 'ekti', 'ek', 'kotha', 'hoise', 'hoyeche', 'hoyese', 'holo', 'hoy',
  'জন্য', 'একটি', 'একটা', 'এক', 'কথা', 'হয়েছে', 'হইছে', 'হলো', 'হয়',
].map((w) => w.normalize('NFC')));

export const CURRENCY_WORDS: Record<string, string[]> = {
  BDT: [
    'taka', 'takar', 'tk', 'bdt', 'teka', 'tekar', 'টাকা', 'টাকার', 'টাকায়',
    'টেকা', 'টেকার', 'ট্যাকা', 'ট্যাকার', 'টেহা', 'টেহার', 'ট্যাহা', 'টেখা', 'টেখার', 'টেঁয়া', 'টেঁয়ার', 'টেয়া', 'টেয়ার',
  ],
  USD: ['usd', 'dollars', 'dollar', 'ডলার'],
  EUR: ['eur', 'euros', 'euro', 'ইউরো'],
  GBP: ['gbp', 'pounds', 'pound', 'পাউন্ড'],
  JPY: ['jpy', 'yen'],
  INR: ['inr'],
  PKR: ['pkr'],
  NPR: ['npr'],
  AED: ['aed', 'dirham', 'dirhams'],
  SAR: ['riyal', 'riyals'],
  MYR: ['myr', 'ringgit'],
  SGD: ['sgd'],
  AUD: ['aud'],
  CAD: ['cad'],
};
/** Money of some other kind, so the default currency would be wrong. */
export const OTHER_CURRENCY_WORDS = ['rupee', 'rupees', 'rupi', 'riyal', 'dinar', 'dinars', 'yuan', 'bucks', 'cent', 'cents', 'রুপি', 'রিয়াল', 'দিরহাম', 'দিনার', 'রিঙ্গিত', 'ইয়েন', 'সেন্ট'];
export const CURRENCY_SYMBOLS: Record<string, string> = { '৳': 'BDT', $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR' };

/** Words that multiply the number in front of them: ২ হাজার, 5 sho, 1.5 lakh. */
export const SCALE_WORDS: [number, string[]][] = [
  [100, ['hundred', 'sho', 'shoto', 'শ', 'শো', 'শত']],
  [1000, ['thousand', 'k', 'hajar', 'hazar', 'ajar', 'হাজার', 'আজার', 'হাযার']],
  [100000, ['lakh', 'lakhs', 'lac', 'লাখ', 'লক্ষ']],
  [10000000, ['crore', 'koti', 'কোটি']],
];
/** সাড়ে ৩ হাজার is 3500. */
export const HALF_WORDS: [number, string[]][] = [[0.5, ['সাড়ে', 'sare', 'saare']], [-0.25, ['পৌনে', 'poune']], [0.25, ['সোয়া', 'soya']]];
/** Often typed for সাড়ে, but also "my share" and "on fertiliser". */
export const MAYBE_HALF_WORDS = ['share', 'সারে'];
export const SUBUNIT_WORDS = ['paisa', 'poisa', 'poisha', 'cents', 'cent', 'পয়সা'];
export const EACH_WORDS = ['each', 'apiece', 'protita', 'protiti', 'proti', 'প্রতিটা', 'প্রতিটি', 'প্রতি'];

/** A number followed by one of these is a quantity, not money. */
export const UNIT_WORDS = [
  'ta', 'ti', 'kg', 'kgs', 'kilo', 'kilos', 'gram', 'grams', 'gm', 'liter', 'liters', 'litre', 'litres', 'ml', 'km', 'gb', 'mb',
  'jon', 'people', 'persons', 'person', 'friends', 'pc', 'pcs', 'piece', 'pieces', 'dozen', 'hali', 'packet', 'packets', 'cup', 'cups', 'plate', 'plates',
  'bottle', 'bottles', 'bag', 'bags', 'box', 'boxes', 'ticket', 'tickets', 'pair', 'pairs', 'times', 'bar', 'percent',
  'days', 'day', 'din', 'week', 'weeks', 'months', 'month', 'mas', 'year', 'years', 'hours', 'hour', 'minutes', 'minute', 'min', 'tarikh', 'am', 'pm',
  'টা', 'টি', 'কেজি', 'কিলো', 'গ্রাম', 'লিটার', 'জন', 'পিস', 'ডজন', 'হালি', 'প্যাকেট', 'কাপ', 'প্লেট', 'বোতল', 'ব্যাগ', 'টিকিট', 'জোড়া', 'বার',
  'দিন', 'সপ্তাহ', 'মাস', 'বছর', 'ঘণ্টা', 'ঘন্টা', 'মিনিট', 'তারিখ',
];
/** Index 0 is January. */
export const MONTHS: string[][] = [
  ['january', 'januari', 'jan', 'জানুয়ারি', 'জানুয়ারী'], ['february', 'februari', 'feb', 'ফেব্রুয়ারি', 'ফেব্রুয়ারী'], ['march', 'mar', 'মার্চ'], ['april', 'apr', 'এপ্রিল'],
  ['may', 'মে'], ['june', 'jun', 'জুন'], ['july', 'jul', 'জুলাই'], ['august', 'agost', 'aug', 'আগস্ট', 'অগাস্ট'],
  ['september', 'septembor', 'sep', 'sept', 'সেপ্টেম্বর'], ['october', 'oktober', 'oktobor', 'oct', 'অক্টোবর'], ['november', 'novembor', 'nov', 'নভেম্বর'], ['december', 'disember', 'disembor', 'dec', 'ডিসেম্বর'],
];
export const MONTH_WORDS = MONTHS.flat();
/** A number after one of these is a label: room 12, road 27. */
export const PLACE_WORDS = ['number', 'room', 'road', 'house', 'flat', 'sector', 'block', 'table', 'level', 'floor', 'class', 'নম্বর', 'নাম্বার', 'রোড', 'বাসা', 'রুম', 'সেক্টর'];
/** "bill no 4521", "for 2026": a number after one of these is not a price. */
export const LABEL_WORDS = ['no', 'id', 'order', 'invoice', 'ticket', 'page', 'pin', 'code', 'year'];
export const JOIN_WORDS = ['and', 'or', 'to', 'then', 'plus', 'ar', 'aar', 'r', 'ebong', 'theke', 'ba', 'tarpor', 'আর', 'এবং', 'ও', 'থেকে', 'বা', 'তারপর'];
/** Said when correcting the previous words: "500 taka, sorry 600". */
export const ASIDE_WORDS = ['no', 'na', 'oh', 'sorry', 'wait', 'actually', 'i mean', 'rather', 'mane', 'vul', 'bhul', 'thuri', 'না', 'সরি', 'মানে', 'ভুল', 'থুড়ি'];
/** Words that take back the amount said just before them. A lone না can also mean "or". */
export const TAKE_BACK_WORDS = ['no', 'sorry', 'wait', 'actually', 'i mean', 'rather', 'mane', 'vul', 'bhul', 'thuri', 'na na', 'না না', 'সরি', 'মানে', 'ভুল', 'থুড়ি'];

/** Words between two separate entries. "or", "to" and "থেকে" never separate them. */
export const ENTRY_JOINERS = ['and then', 'and also', 'and', 'then', 'also', 'plus', 'ar', 'aar', 'r', 'ebong', 'tarpor', 'tarpore', 'আর', 'এবং', 'ও', 'তারপর', 'তারপরে', 'তার পর'];
/** With these, a second amount is part of the first one, or comes back: "dinner 500, my share 200". */
export const SAME_MONEY_WORDS = [
  'total', 'altogether', 'in all', 'overall', 'sum', 'share', 'change', 'discount', 'back', 'left', 'remaining', 'balance', 'due', 'advance', 'including', 'included', 'out of', 'of which', 'instead', 'but', 'not',
  'mot', 'miliye', 'mile', 'baki', 'ferot', 'chhar', 'vag', 'bhag', 'kintu',
  'মোট', 'মিলিয়ে', 'মিলে', 'বাকি', 'ফেরত', 'ছাড়', 'ভাগ', 'সহ', 'কিন্তু',
];
/** Money that came in or moved. Such a part must not become an expense because of a "spent" elsewhere. */
export const OTHER_MONEY_WORDS = [
  'got', 'get', 'earned', 'earn', 'received', 'salary', 'income', 'sold', 'gave', 'sent', 'withdrew', 'deposited', 'saved', 'transferred', 'won',
  'beton', 'bikri', 'pelam', 'pailam', 'dilo', 'nilam', 'tullam', 'jomalam', 'ay', 'pathalo', 'pathaise', 'pathaiche', 'pathiyeche', 'pathalam', 'pathailam',
  'বেতন', 'বিক্রি', 'পেলাম', 'পেয়েছি', 'দিলো', 'দিল', 'নিলাম', 'তুললাম', 'জমালাম', 'আয়',
  'পাঠালো', 'পাঠাল', 'পাঠাইলো', 'পাঠাইছে', 'পাঠিয়েছে', 'পাঠালাম', 'পাঠাইলাম', 'পাঠিয়েছি',
];
/** School fees go out, a salary comes in. */
export const SCHOOL_FEE_WORDS = ['স্কুলের বেতন', 'কলেজের বেতন', 'schooler beton', 'school er beton', 'colleger beton', 'college er beton'];
/** One plan with a start and an end, not two reminders. */
export const SPAN_WORDS = ['from', 'between', 'until', 'till', 'ends', 'closes', 'finishes', 'theke', 'porjonto', 'থেকে', 'পর্যন্ত', 'শেষ'];
/** "every day at 8 am and 9 pm to drink water" is one plan too. */
export const REPEAT_WORDS = ['every', 'daily', 'protidin', 'প্রতিদিন', 'রোজ'];

export const DATE_WORDS = {
  today: ['today', 'tonight', 'this morning', 'this afternoon', 'this evening', 'aj', 'aaj', 'ajke', 'aajke', 'ajka', 'আজ', 'আজকে', 'আজকের', 'আজকা', 'আইজ', 'আইজকা'],
  yesterday: ['yesterday', 'last night', 'last nite', 'gotokal', 'gotkal', 'gato kal', 'gotorate', 'goto rate', 'gato rate', 'গতকাল', 'গত কাল', 'গতরাতে', 'গত রাতে', 'গতরাত', 'গত রাত', 'গতরাতের', 'গত রাতের'],
  tomorrow: ['tomorrow', 'tmrw', 'agamikal', 'agami kal', 'agamikaal', 'আগামীকাল', 'আগামী কাল', 'আগামিকাল'],
  dayAfterTomorrow: ['day after tomorrow', 'agami porshu', 'আগামী পরশু'],
  dayBeforeYesterday: ['day before yesterday', 'gato porshu', 'goto porshu', 'গত পরশু', 'গতপরশু'],
  /** "কাল" means BOTH yesterday and tomorrow in Bangla; "পরশু" is day-after-tomorrow or day-before-yesterday. */
  bareKal: ['kal', 'kaal', 'kalke', 'kalker', 'kail', 'kailka', 'কাল', 'কালকে', 'কালকের', 'কালকা', 'কাইল', 'কাইলকা', 'কাইলকে'],
  porshu: ['porshu', 'parshu', 'porshudin', 'porshu din', 'পরশু', 'পরশুদিন', 'পরশু দিন', 'পরশুর'],
};

/** Index = JS getDay() (0 = Sunday). */
export const WEEKDAYS: string[][] = [
  ['sunday', 'robibar', 'রবিবার'],
  ['monday', 'shombar', 'sombar', 'সোমবার'],
  ['tuesday', 'mongolbar', 'মঙ্গলবার'],
  ['wednesday', 'budhbar', 'বুধবার'],
  ['thursday', 'brihoshpotibar', 'brihospotibar', 'বৃহস্পতিবার'],
  ['friday', 'shukrobar', 'sukrobar', 'শুক্রবার'],
  ['saturday', 'shonibar', 'sonibar', 'শনিবার'],
];

export type Period = 'morning' | 'noon' | 'afternoon' | 'evening' | 'night';
export const PERIOD_WORDS: Record<Period, string[]> = {
  morning: ['sokal', 'shokal', 'sokale', 'shokale', 'সকাল', 'সকালে', 'bhor', 'bhore', 'vor', 'vore', 'ভোর', 'ভোরে'],
  noon: ['dupur', 'dupure', 'দুপুর', 'দুপুরে'],
  afternoon: ['bikal', 'bikel', 'bikale', 'bikele', 'বিকাল', 'বিকেল', 'বিকালে', 'বিকেলে'],
  evening: ['shondha', 'sondha', 'shondhay', 'sondhay', 'সন্ধ্যা', 'সন্ধ্যায়'],
  night: ['raat', 'rat', 'raate', 'রাত', 'রাতে'],
};
export const ENGLISH_PERIOD_WORDS: Record<Period, string[]> = {
  morning: ['morning'], noon: ['noon'], afternoon: ['afternoon'], evening: ['evening'], night: ['night', 'tonight', 'midnight'],
};

const HOUSE_RENT = [
  ...['বাসা', 'বাসার', 'বাড়ি', 'বাড়ির', 'ঘর', 'ঘরের', 'দোকান', 'দোকানের'].flatMap((w) => [`${w} ভাড়া`, `${w}ভাড়া`]),
  ...['basa', 'basha', 'basar', 'bari', 'barir', 'ghor', 'ghorer', 'dokan', 'dokaner'].flatMap((w) => [`${w} vara`, `${w} bhara`]),
];
/** What a Bangla noun may end in here. "বাসা" (home) must not count as "বাস" (bus). */
export const NOUN_ENDING = '(?:(?:টা|টি|গুলো|গুলি)?(?:য়ের|ের|য়ে|ে|র|তে|য়|কে|ত)?|ভাড়া|পত্র|দাবার)';
export const EXPENSE_CATEGORY_WORDS: Record<string, string[]> = {
  Food: ['food', 'lunch', 'dinner', 'breakfast', 'snack', 'snacks', 'grocery', 'groceries', 'meal', 'tea', 'coffee', 'restaurant', 'khabar', 'nasta', 'খাবার', 'খাবারের', 'খাওয়া', 'নাস্তা', 'নাস্তার',
    'cha', 'rice', 'fish', 'meat', 'chicken', 'vegetables', 'milk', 'cake', 'sweets', 'juice', 'biryani', 'samosa', 'singara',
    'কফি', 'চা', 'চায়ে', 'চাল', 'ফল', 'মাছ', 'মাংস', 'সবজি', 'দুধ', 'ফলমূল', 'ভাত', 'বিরিয়ানি', 'লাঞ্চ', 'ডিনার', 'রেস্টুরেন্ট', 'মিষ্টি', 'কেক', 'সিঙ্গারা', 'জুস',
    'khailam', 'khaisi', 'khelam', 'kheyechi', 'খাইলাম', 'খাইছি', 'খেলাম', 'খেয়েছি'],
  Transport: ['transport', 'bus', 'rickshaw', 'cng', 'uber', 'pathao', 'taxi', 'ট্যাক্সি', 'বাইক', 'সিএনজি', 'উবার', 'পাঠাও', 'ট্রেন', 'train', 'fuel', 'petrol', 'jatayat', 'যাতায়াত', 'যাতায়াতে', 'বাস', 'রিকশা', 'রিকশায়', 'রিক্সা', 'রিক্সায়'],
  Bills: ['bill', 'bills', 'electricity', 'gas', 'water', 'internet', 'wifi', 'rent', 'recharge', 'রিচার্জ', 'bidyut', 'biddut', ...HOUSE_RENT, 'বিল', 'বিদ্যুৎ', 'ইন্টারনেট'],
  Shopping: ['shopping', 'clothes', 'shirt', 'shoes', 'laptop', 'fridge', 'kenakata', 'কেনাকাটা', 'শপিং', 'জামা', 'শার্ট', 'প্যান্ট', 'ল্যাপটপ', 'ফ্রিজ'],
  Health: ['medicine', 'doctor', 'hospital', 'pharmacy', 'oshudh', 'ousudh', 'ওষুধ', 'ঔষধ', 'ডাক্তার'],
  Education: ['tuition', 'school', 'book', 'books', 'course', 'photocopy', 'বই', 'বইমেলা', 'স্কুলের বেতন', 'কলেজের বেতন', 'টিউশন', 'ফটোকপি'],
  Family: ['family', 'gift', 'ammu', 'abbu', 'amma', 'abba', 'পরিবার', 'উপহার', 'আম্মু', 'আব্বু', 'আম্মা', 'আব্বা'],
  Other: ['haircut', 'salon', 'movie', 'cinema', 'সেলুন', 'সিনেমা', 'চুল কাটা'],
};
/** Things bought by the piece: they name the category, but "20 eggs" stays a count, not a price. */
export const COUNTED_ITEM_WORDS: Record<string, string[]> = {
  Food: ['chips', 'biscuit', 'biscuits', 'egg', 'eggs', 'fruit', 'fruits', 'bread', 'বিস্কুট', 'চিপস', 'ডিম', 'রুটি', 'মুরগি'],
  Shopping: ['dress', 'ড্রেস', 'জুতা', 'শাড়ি', 'পাঞ্জাবি'],
  Education: ['pen', 'pens', 'notebook', 'কলম', 'খাতা'],
};
/** "bazar" can be any shopping, but it is mostly food, so it is Food. */
EXPENSE_CATEGORY_WORDS.Food.push('bazar', 'বাজার');
