// Small talk about the customer's day ("India has a match today", "it's raining
// in Chennai", "in-laws are coming"): a person behind the counter would say
// something warm and show one thing that fits the moment. The planner often
// plans no search for these, and the answer then named products from memory,
// with no link. When the plan has no search, the moment picks one here
// (tester sheet, 24 Dec: the cricket → air fryer answer was liked).
const MOMENTS = [
  [/\b(cricket|match|ipl|world ?cup|movie night|friends (are )?coming|game night|kitty party|party)\b/i, { query: "air fryer", category: "Cooking Appliances > Air Fryer" }],
  [/\b(rain|raining|rainy|monsoon|pakoras?|bajji|bhajji)\b/i, { query: "kadai for frying", category: "Cookware > Kadai" }],
  [/\b(winter|cold|freezing|chilly|snow)\b/i, { query: "electric kettle", category: "Breakfast and Snacks > Kettles" }],
  [/\b(hot|summer|heat|degrees|sweating)\b/i, { query: "steel water bottle", category: "Accessories > Bottles and Flasks" }],
  [/\b(picnic|trip|travel|journey|hostel|college|trek)\b/i, { query: "flask", category: "Accessories > Bottles and Flasks" }],
  [/\b(in-?laws?|mother-in-law|guests?|relatives|visiting|coming to stay|potluck)\b/i, { query: "pressure cooker 5 litre", category: "Pressure Cookers" }],
  [/\b(moved|new (flat|home|house|kitchen)|just (got )?married|housewarming|setting up)\b/i, { query: "pressure cooker combo", category: "Pressure Cookers > Pressure Cookers Combo" }],
  [/\b(diwali|deepavali|pongal|onam|eid|christmas|navratri|sankranti|ganesh|chaturthi|durga|puja|festival|holi|sadya)\b/i, { query: "kadai", category: "Cookware > Kadai" }],
  [/\b(birthday|anniversary|retired|retiring|retirement|first salary|salary|promotion|new job|graduat\w*)\b/i, { query: "gift set", category: "Cookware > Cookware Combo" }],
  [/\b(diet|weight|healthy|fitness|pregnant|less oil)\b/i, { query: "air fryer", category: "Cooking Appliances > Air Fryer" }],
  [/\b(maid|cook) (is )?(on leave|not coming|absent)|cooking alone|no time|busy\b/i, { query: "pressure cooker", category: "Pressure Cookers" }],
];

// The search for a remark about their day, or null.
export function momentSearch(text) {
  const t = String(text ?? "");
  // A remark, not a question ("is the handle hot?" is about a product).
  if (t.length > 160 || /\?/.test(t)) return null;
  for (const [re, search] of MOMENTS) if (re.test(t)) return { ...search };
  return null;
}
