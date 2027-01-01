// A message that isn't words: keyboard mash ("asdfghjkl", "sdkfj 2938"), symbols
// ("@@@@", ";;;;", "--__--"), one letter held down ("zzzzz"), letters and digits
// in turn ("1a2b3c"), "bla bla". Testers sent these (24 Dec sheet); the model
// read "@@@@" as an attack on its setup, "~~~~" as "are you a person?", and
// "!!!!!!!" after a question as an answer. Caught here, the answer is told so
// plainly, for any model. Digits alone are not noise (a number, a pincode, a
// quantity), nor are short words ("ok", "hmm"), nor any Indian script.
const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890"];
const onKeyboardRow = (w) => w.length >= 4 && ROWS.some((r) => r.includes(w) || [...r].reverse().join("").includes(w));
const BLA = new Set(["bla", "blah", "blabla", "blahblah", "abc", "xyz", "asdf", "qwerty", "test123", "lorem", "ipsum"]);

function noiseToken(t) {
  if (!/[a-z0-9]/i.test(t)) return true; // symbols only
  const w = t.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (/^\d+$/.test(w)) return null; // digits: neither noise nor words
  if (BLA.has(w)) return true;
  // Words with no vowels people do type ("hmmm", "pls", "thx", "GST"), and codes in capitals ("PSSP", "BLDC").
  if (/^(h+m+|m{2,}|pl[sz]|thx|thnx|nvm|sry|msg|gst|ltrs?|mrp|lpg|bldc|rpm|sms|cm|mm|kg|ml|hrs|mins|tv|ac|dc|pc|st|nd|rd|th|sh+|brr+|grr+|tsk|why|my|by|fry|dry|try|shy|gym|rhythm)$/.test(w)) return false;
  if (/^[A-Z0-9]{2,6}$/.test(t.replace(/[^A-Za-z0-9]/g, ""))) return /\d/.test(t) && /[A-Z]/.test(t) ? false : t.length <= 6 && /^[A-Z]+$/.test(t) ? false : null;
  if (w.length === 1) return "letter";
  if (w.length >= 4 && /^(.)\1+$/.test(w)) return true; // zzzzz
  if (w.length >= 4 && /^(.{1,3})\1{2,}$/.test(w)) return true; // jfjfjf, xyzxyzxyz
  if (/^(?:[a-z]{1,2}\d{1,2}){3,}[a-z]?$|^(?:\d{1,2}[a-z]{1,2}){3,}\d?$/.test(w)) return true; // 1a2b3c, o0o0o0
  if (/[a-z]/.test(w) && /\d/.test(w) && /[^a-z0-9]/i.test(t) && t.length >= 8) return true; // abc123xyz!@#
  const letters = w.replace(/\d/g, "");
  if (onKeyboardRow(letters)) return true;
  const vowels = (letters.match(/[aeiou]/g) ?? []).length;
  if (letters.length >= 4 && vowels === 0) return true; // sdkfj, hjkhjk
  if (letters.length >= 8 && vowels / letters.length < 0.25) return true; // qazwsxedc
  return false;
}

export function isNoise(text) {
  const s = String(text ?? "").trim();
  // A lone "?" or "??" means "what do you mean?", not noise.
  if (!s || s.length > 60 || /[^\x00-\x7F]/.test(s) || /^\?{1,3}$/.test(s)) return false;
  const tokens = s.split(/\s+/);
  const kinds = tokens.map(noiseToken);
  if (kinds.includes(false)) return false;
  // "a s d f": single letters only when there are four or more of them.
  const letters = kinds.filter((k) => k === "letter").length;
  if (letters && letters < 4) return false;
  return kinds.some((k) => k === true || k === "letter");
}
