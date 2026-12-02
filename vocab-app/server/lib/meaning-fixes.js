// Exact Arabic meanings for small words that the AI used to give a loose or wrong meaning (along = «معاً»).
// They are applied once per deploy to rows that already exist (data/meaning-fixes.js) and win over the AI for new rows.
// [word, Arabic meaning] — the 1–3 most common senses, most frequent first.
export const MEANING_FIXES = [
  ['along', 'على طول / بمحاذاة'], ['across', 'عبر / على الجانب الآخر من'], ['among', 'بين (أكثر من اثنين)'],
  ['against', 'ضد / مقابل'], ['toward', 'نحو / باتجاه'], ['towards', 'نحو / باتجاه'], ['within', 'ضمن / خلال'],
  ['without', 'بدون'], ['beyond', 'ما وراء / أبعد من'], ['despite', 'على الرغم من'], ['unless', 'ما لم / إلا إذا'],
  ['whether', 'سواء / إن كان'], ['whereas', 'بينما / في حين أن'], ['although', 'مع أن / رغم أن'], ['though', 'مع أن / رغم أن'],
  ['however', 'لكن / مع ذلك'], ['therefore', 'لذلك / وبالتالي'], ['instead', 'بدلًا من ذلك'], ['rather', 'بالأحرى / إلى حد ما'],
  ['quite', 'تمامًا / إلى حد ما'], ['almost', 'تقريبًا'], ['nearly', 'تقريبًا'], ['already', 'بالفعل / من قبل'],
  ['yet', 'بعد / حتى الآن / ومع ذلك'], ['still', 'ما زال / مع ذلك'], ['even', 'حتى / حتى لو'], ['just', 'للتو / فقط'],
  ['only', 'فقط / الوحيد'], ['ever', 'أبدًا / في أي وقت'], ['either', 'أحدهما / أي منهما / أيضًا (في النفي)'],
  ['neither', 'لا هذا ولا ذاك'], ['besides', 'بالإضافة إلى / فضلًا عن'], ['beside', 'بجانب'], ['throughout', 'طوال / في جميع أنحاء'],
  ['upon', 'على / عند'], ['onto', 'إلى / على (حركة نحو السطح)'], ['beneath', 'تحت / أسفل'], ['behind', 'خلف / وراء'],
  ['via', 'عبر / من خلال'], ['per', 'لكل / في كل'], ['plus', 'زائد / بالإضافة إلى'], ['during', 'أثناء / خلال'],
  ['until', 'حتى / إلى أن'], ['since', 'منذ / بما أن'], ['unlike', 'بخلاف / على عكس'], ['else', 'غير ذلك / آخر'],
  ['otherwise', 'وإلا / بخلاف ذلك'], ['meanwhile', 'في هذه الأثناء'], ['moreover', 'علاوة على ذلك'],
  ['furthermore', 'فضلًا عن ذلك / علاوة على ذلك'], ['nevertheless', 'ومع ذلك'], ['anyway', 'على أي حال'],
  ['actually', 'في الواقع'], ['basically', 'في الأساس / بشكل أساسي'], ['currently', 'حاليًا'], ['recently', 'مؤخرًا'],
  ['suddenly', 'فجأة'], ['probably', 'على الأرجح'], ['apparently', 'على ما يبدو'], ['exactly', 'بالضبط / تمامًا'],
  ['mostly', 'في الغالب'], ['eventually', 'في النهاية / مع مرور الوقت'], ['indeed', 'بالفعل / حقًا'], ['perhaps', 'ربما'],
  ['hardly', 'بالكاد'], ['barely', 'بالكاد'], ['merely', 'مجرد / فقط'], ['simply', 'ببساطة / فقط'],
];
const BY_KEY = new Map(MEANING_FIXES.map(([w, ar]) => [w, ar]));
/** The exact meaning for a word, or null. */
export const fixedMeaning = (term) => BY_KEY.get(String(term || '').trim().toLowerCase()) || null;
