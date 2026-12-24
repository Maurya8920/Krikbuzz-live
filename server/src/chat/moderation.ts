/**
 * Blocks clear abuse in English, Hindi and Hinglish without calling any service,
 * so it is instant and always available. AI moderation comes on top of this.
 *
 * Only whole words are compared. "class" and "Scunthorpe" must stay allowed.
 */
const BLOCKED_WORDS = new Set(
  `fuck fucker fucking fucked fuckoff motherfucker bitch bitches bastard asshole arsehole dickhead
   cunt slut whore wanker prick twat bullshit shit retard faggot nigger nigga
   madarchod maderchod madarchood behenchod bhenchod benchod behanchod bhosdike bhosdi bhosadike bsdk
   chutiya chutiye chutia chootiya gandu gaandu gand gaand lund lauda lavda loda lode randi
   harami haramkhor haramzada haramzade kamina kamine kutta kutte kutiya suar jhatu jhaatu tatti
   मादरचोद बहनचोद भोसड़ीके भोसडीके चूतिया चुतिया गांडू गांड लंड लौड़ा रंडी हरामी हरामखोर हरामज़ादा कमीना कुत्ते कुतिया`
    .split(/\s+/)
    .map(clean),
);

/** Long enough to look for inside joined letters: "a f u c k" is "afuck". */
const LONG_WORDS = [...BLOCKED_WORDS].filter((word) => word.length >= 4);

/** Compared after clean(), so double letters are already single: "kill" is "kil". */
const BLOCKED_PHRASES = [
  /\bkil (yourself|urself|you|u)\b/,
  /\bkys\b/,
  /\bgo die\b/,
  /\bteri (ma|behen|behan) (ki|ka|ko)\b/,
  /\bma ki (ankh|chut)\b/,
  /\bjan se mar (dunga|dalunga)\b/,
];

const LOOKALIKES: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

/** Lower case, same form for look-alike letters, and "fuuuck" becomes "fuck". */
function clean(word: string): string {
  return word
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/(\p{L})\1+/gu, '$1');
}

export function isAbusive(text: string): boolean {
  const plain = clean(text);
  const swapped = clean(plain.replace(/[013457@$!]/g, (c) => LOOKALIKES[c]!));

  for (const version of new Set([plain, swapped])) {
    // Marks belong to Hindi letters, so they stay inside the word.
    const words = version.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
    if (words.some((word) => BLOCKED_WORDS.has(word))) return true;
    if (BLOCKED_PHRASES.some((phrase) => phrase.test(words.join(' ')))) return true;
    // "f u c k" and "f.u.c.k": join letters that stand alone.
    for (const run of words.join(' ').match(/(?<!\S)\p{L}(?: \p{L}(?!\S))+/gu) ?? []) {
      const joined = clean(run.replaceAll(' ', ''));
      if (LONG_WORDS.some((word) => joined.includes(word))) return true;
    }
  }
  return false;
}
