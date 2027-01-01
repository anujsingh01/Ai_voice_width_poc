// Messages that aren't words (server/noise.js), and real ones that must not be taken for them.
//   node test/noise.mjs
import { isNoise } from "../server/noise.js";

const NOISE = ["w@#$%123XYZ", "asdfghjkl", "qwertyuiop", "zxcvbnm,./", "!!!!!!!", "????", "...", "jjjjjjjjjjj", "%%%%%^^^&&&", "lkjhg 9876 poiu", "aaaaaaaaaaaa", "1a2b3c4d5e", "xyzxyzxyz", "@@@@", "#$%^&*()", "kjsdhf kjsdhf", "mnbvcxz 000", "]]][[[", "ppppp ooooo iiii", "qazwsxedc", "zzzzz", "bla bla bla blah", "ghfjdk", "o0o0o0o0", "~~~~~~", "sdkfj 2938 ksdj", ";;;;;;", "abc123xyz!@#", "rtyu fghj vbnm", "a s d f g h", "1q2w3e4r5t", "--__--__--", "jfjfjfjfjf"];
const WORDS = ["ok", "hmm", "hmmm", "12345", "9840123456", "PSSP", "I want 40 pieces of Single Sandwich Fixed - PSSP", "otg", "5l cooker", "3 burner", "pls", "thx", "svachh", "Hi!!!", "hello?", "?", "??", "yes", "no", "BLDC fan", "GST invoice?", "price?", "size?", "I airfyer cooker", "presure coker 5 ltr", "mixy for chutny", "gass stov 3 burnr", "toster", "chimny for kichen", "mujhe 5 litre cooker chahiye", "sasta mixer batao", "k", "kk", "nhi", "hm", "plz help", "why?", "Prestige PIC 20", "600042", "4 L", "2 ltr", "dry fry", "मुझे कुकर चाहिए", "எனக்கு குக்கர் வேணும்"];
let bad = 0;
for (const t of NOISE) if (!isNoise(t)) { bad++; console.log(`missed noise: ${t}`); }
for (const t of WORDS) if (isNoise(t)) { bad++; console.log(`taken for noise: ${t}`); }
console.log(`${NOISE.length + WORDS.length - bad}/${NOISE.length + WORDS.length}`);
process.exit(bad ? 1 : 0);
