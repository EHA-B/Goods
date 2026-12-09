const ones = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة"];
const tens = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const teens = ["عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر"];
const hundreds = ["", "مئة", "مئتان", "ثلاثمئة", "أربعمئة", "خمسمئة", "ستمئة", "سبعمئة", "ثمانمئة", "تسعمئة"];
const scales = [["", "", ""], ["ألف", "ألفان", "آلاف"], ["مليون", "مليونان", "ملايين"], ["مليار", "ملياران", "مليارات"], ["تريليون", "تريليونان", "تريليونات"]];
function triplet(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(hundreds[Math.floor(n/100)]);
  const rest = n % 100;
  if (rest > 0 && rest < 10) parts.push(ones[rest]);
  else if (rest >= 10 && rest < 20) parts.push(teens[rest-10]);
  else if (rest >= 20) parts.push([ones[rest%10], tens[Math.floor(rest/10)]].filter(Boolean).join(" و"));
  return parts.join(" و");
}
function integerWords(n: number): string {
  if (n === 0) return "صفر";
  const parts: string[] = [];
  for (let i=0; n>0 && i<scales.length; i++, n=Math.floor(n/1000)) {
    const group = n%1000;
    if (!group) continue;
    const [single,dual,plural] = scales[i];
    parts.unshift(i === 0 ? triplet(group) : group === 1 ? single : group === 2 ? dual : `${triplet(group)} ${group < 11 ? plural : single}`);
  }
  return parts.join(" و");
}
export function amountInArabicWords(value: number, currency = "SYP"): string {
  const cents = Math.round(Math.abs(value)*100);
  if (!Number.isSafeInteger(cents)) return `${value} ${currency} فقط لا غير`;
  const whole = Math.floor(cents/100), fraction = cents%100;
  const unit = currency === "SYP" ? "ليرة سورية" : currency === "USD" ? "دولار أمريكي" : currency;
  const sub = currency === "SYP" ? "قرش" : currency === "USD" ? "سنت" : "جزء من مئة";
  const words = integerWords(whole);
  return `${value < 0 ? "سالب " : ""}${words} ${unit}${fraction ? ` و${integerWords(fraction)} ${sub}` : ""} فقط لا غير`;
}
