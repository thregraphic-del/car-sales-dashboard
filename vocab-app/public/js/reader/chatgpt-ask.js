// 🧠 «اسأل ChatGPT»: a ready message (the analysis prompt) with the whole text attached is copied, and ChatGPT opens in a new tab
// (the learner is already signed in there): paste, send, then ask anything about the text. Nothing is sent from our side.
import { toast, openModal, closeModal, copyText } from '../core/ui.js';
import { openLinkApp } from '../core/open-app.js';

// Two kinds of clip, two messages: a clip with real content gets the deep analysis; a vlog or a challenge is simply told
// as a story (events → ending → what was worth hearing), never treated as a lecture.
const DEEP = [
  'أنت خبير في تحليل المعرفة والتفكير النقدي واستخلاص الأفكار الجوهرية.',
  '',
  'حلّل النص بعمق، واستخرج زبدته الفكرية وفق الآتي:',
  '',
  'أولاً: أبرز الأفكار',
  '',
  '* اعرض الأفكار كتعداد بعناوين واضحة ودقيقة.',
  '* تحت كل فكرة: سطر يشرح جوهرها العميق بلهجة عامية بسيطة، وسطر لمثال واقعي يوضحها.',
  '',
  'ثانياً: التطبيق',
  '',
  '* استخرج خطوات عملية مختصرة لتحويل الأفكار إلى سلوك وممارسة.',
  '',
  'معايير التحليل:',
  '',
  '* استنبط المبادئ والأفكار الخفية، لا تكتفِ بتلخيص الكلام الظاهر.',
  '* ركّز على ما يستحق الفهم والتذكر فقط.',
  '* اجمع الأفكار المتشابهة واحذف التكرار.',
  '* حافظ على العمق بأقل عدد ممكن من الكلمات.',
  '* اجعل الشرح واضحاً وطبيعياً وسهل الاستيعاب.',
  '',
  'النتيجة المطلوبة: معرفة مركّزة؛ أفهم منها الفكرة وسبب أهميتها وكيف أطبقها، دون حشو أو إطالة.',
  '',
  'النص:',
].join('\n');
const STORY = [
  'أنت راوي ملخّصات ذكي وخفيف الظل. النص التالي من فلوق أو مقطع تحدٍّ، فلا تتعامل معه كمحاضرة ولا تحلله تحليلًا فكريًا ثقيلًا.',
  '',
  'اكتب لي بلهجة عامية بسيطة، كأنك تحكيها لصديق:',
  '',
  'أولاً: الأحداث',
  '* احكِ لي ما جرى بالترتيب في نقاط قصيرة وواضحة.',
  '',
  'ثانياً: النهاية',
  '* كيف انتهى المقطع؟ من فاز أو ما النتيجة أو آخر ما حدث.',
  '',
  'ثالثاً: أهم ما قالوه',
  '* الجمل أو المعلومات المفيدة فقط (نصيحة، معلومة، موقف يستحق التذكر). وإن لم يكن فيه شيء مفيد فقل ذلك بصراحة.',
  '',
  'اختصر، بدون حشو ولا إعادة للنص.',
  '',
  'النص:',
].join('\n');
const KINDS = { story: STORY, deep: DEEP };
const KIND_KEY = 'gpt.kind';

/** The learner says what kind of clip it is (two buttons; the last choice is the highlighted one), then the message goes to ChatGPT. */
export function askChatGpt(lines, opts = {}) {
  let last = 'deep';
  try { last = localStorage.getItem(KIND_KEY) === 'story' ? 'story' : 'deep'; } catch { /* no storage */ }
  const box = openModal(`<div class="gptkind">
      <h2 style="margin:0 0 6px">نوع المقطع؟</h2>
      <p class="small muted" style="margin:0 0 14px">نغيّر طلبنا لـChatGPT حسب نوعه.</p>
      <div class="stack" style="gap:10px">
        <button type="button" class="btn ${last === 'story' ? 'primary' : ''}" data-kind="story"><span>🎬 فلوق أو تحدٍّ</span><small class="tiny muted" style="display:block">الأحداث ← النهاية ← أهم ما قالوه</small></button>
        <button type="button" class="btn ${last === 'deep' ? 'primary' : ''}" data-kind="deep"><span>💡 مفيد · موضوع مهم · حوار · إلقاء</span><small class="tiny muted" style="display:block">أبرز الأفكار ← التطبيق</small></button>
      </div>
    </div>`);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    try { localStorage.setItem(KIND_KEY, b.dataset.kind); } catch { /* ignore */ }
    closeModal();
    sendToChatGpt(lines, KINDS[b.dataset.kind], opts);
  });
}

/** @param {string[]} lines the text, one sentence per item @param {string} head the message that goes before it @param {{onTap?: () => void}} o */
async function sendToChatGpt(lines, head, { onTap } = {}) {
    const body = lines.join('\n');
    const full = `${head}\n\n${body}`;
    onTap?.();
    const fits = encodeURIComponent(full).length <= 7000; // short enough to travel inside the link (?q=) → the box arrives filled
    const url = fits ? `https://chatgpt.com/?q=${encodeURIComponent(full)}` : 'https://chatgpt.com/';
    if (fits && body.length <= 3500) {
      // a short text: straight to ChatGPT with the whole message in the box (also copied, in case the box stays empty)
      copyText(full); // copied first: the app opens without the text, so it is pasted there
      const opened = openLinkApp(url); // the ChatGPT app first; the website if the app is not there
      toast(opened ? '✓ فتحنا ChatGPT — الرسالة منسوخة، الصقها واضغط إرسال' : 'المتصفح منع فتح ChatGPT — افتحه والصق (الرسالة منسوخة)');
      return;
    }
    // a long text: the message is copied; one short card pair says what to do, one button opens ChatGPT
    const ok = await copyText(full);
    const I = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    openModal(`<div class="gpt2">
        <div class="gpt2-logo"><span class="gpt-mark" aria-hidden="true"></span></div>
        <div class="gpt2-steps" dir="ltr">
          <div class="gpt2-card" dir="rtl"><i class="gpt2-n">1</i><span class="gpt2-ic">${I('<rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>')}</span><b>الصق</b><p>${ok ? 'تم نسخ النص مع أمر لاستخراج الملخص.' : 'ما قدرنا ننسخ — بعد ما يفتح: المس مربع الكتابة مطوّلًا ← «لصق».'}</p></div>
          <span class="gpt2-arrow" aria-hidden="true">›</span>
          <div class="gpt2-card" dir="rtl"><i class="gpt2-n">2</i><span class="gpt2-ic">${I('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>')}</span><b>انسخ</b><p>يمكنك الاحتفاظ بالملخص في «أفكاري».</p></div>
        </div>
        <a class="btn primary gpt2-go" href="${url}" target="_blank" rel="noopener" data-close>${I('<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>')}<span>انتقل إلى ChatGPT</span></a>
      </div>`);
}
