// The sales engine: how the assistant moves a shopper from looking to buying.
// The planner (planner.js) already reads the chat every turn; it also notes
// what the shopper has told us (family size, stove, budget...) and where the
// sale is (browsing, discover, choose, objection, ready, service). Here that
// becomes two short lines next to the question: what we know about them, so
// nothing is asked twice, and what a good salesperson does at this step.
//
// Everything it may offer comes from the website itself: each product's
// discount, combos and packs, and the delivery and payment terms on the
// store's own pages (storeOffers). Nothing is invented.

import crypto from "node:crypto";

const inr = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

// "SHOPPER SO FAR: pressure cooker; cooks for 4; induction; budget ₹3,000".
// said: everything the customer wrote, so a budget they never gave is left out.
export function shopperLine(s = {}, said = "") {
  const bits = [];
  const digits = String(said).replace(/(\d),(\d)/g, "$1$2");
  const budgetSaid = Number(s.budget) > 0 && (new RegExp(`\\b${Number(s.budget)}\\b`).test(digits) || new RegExp(`\\b${Number(s.budget) / 1000}\\s?k\\b`, "i").test(digits));
  if (s.for) bits.push(String(s.for));
  if (Number(s.people) > 0) bits.push(`cooks for ${Number(s.people)}`);
  if (/^(gas|induction)$/i.test(s.stove ?? "")) bits.push(`cooks on ${s.stove.toLowerCase()}`);
  if (budgetSaid) bits.push(`budget ${inr(s.budget)}`);
  if (s.prefers) bits.push(`wants ${s.prefers}`);
  if (s.occasion) bits.push(String(s.occasion));
  return bits.length ? `SHOPPER SO FAR (from what they said; don't ask any of this again): ${bits.join("; ")}.` : "";
}

const STEP = {
  browsing: "They're looking around. Be light and friendly: show one well-discounted everyday product and ask one easy question about their kitchen. No pressure.",
  discover: "First suggest a sensible product so they see something real, then end the reply with the one question that matters most for choosing (how many they cook for, gas or induction, or budget): one question, never two, and nothing after it. When your pick works on both gas and induction, the stove doesn't change the choice: ask how many they cook for or their budget instead of gas or induction. If you asked something before and they didn't answer, don't ask it again: recommend what suits either case (one that works on both gas and induction).",
  choose: "Recommend one best pick for them, with the reason in their kitchen's terms and its discount. Add one alternative only if it truly helps: a cheaper one, or a step up and exactly what the extra money buys. When they need two of a kind, a combo or set from the results with its own discount is a good pick. End by asking if it suits them, or invite them to tap Add to cart on the card (not \"gas or induction?\" when your pick works on both: it fits either).",
  ready: "They're ready to buy. Confirm the pick in one line (name, size, price) and tell them to tap Add to cart on the card (that puts it in their cart; they place the order at checkout, so never say tapping it confirms or places the order). If it helps, add one store term from STORE OFFERS (free delivery, cash on delivery) in your own words and their language, with its amounts and conditions exactly as written there. Then, only if the results show an in-stock add-on that truly goes with it (a spare gasket for that cooker's size, a tawa for a stove), offer it in one optional line with its price; if there isn't one, say nothing about add-ons. Ask no new questions.",
  service: "Help them fully and kindly first. Don't sell unless they ask.",
};
const OBJECTION = {
  price: "Price is the worry. Respect it: offer the closest cheaper option that does the same job (or a smaller size), with the exact saving in rupees. If the first pick is worth the extra, say why in one line (warranty years, material that lasts).",
  competitor: "They're comparing with another brand. Be fair and never run the other brand down: give two concrete things this Prestige product offers from its page (warranty years, spillage control, induction base, the service network on 080-46824000) and its current discount. Another store or site (Amazon, Flipkart, a shop): you don't know their prices or offers, so never say the price is the same, higher or lower there; say what buying here gives (straight from Prestige, the warranty, returns as the store's policy says, free delivery over ₹500, cash on delivery) and end with one short next step.",
  doubt: "They have a doubt. Answer it with facts from the product page or the store pages (warranty, returns, delivery, cash on delivery), then bring them back to the pick. Never claim another store's or site's price or offer (Amazon, Flipkart): you don't know them.",
  think: "They want to think. No pressure: sum up their best pick in one line (name, price, discount) so it's easy to decide later, mention it stays here in the chat, and ask if anything is holding them back.",
};

// The two lines that go next to the question, or "" when there's nothing to add.
export function salesNote(plan, voice, said) {
  if (!plan) return "";
  // A cooker for a household they've told us about: the size is settled, so it's time to choose,
  // not to ask more ("we are 6 people, which cooker?" was answered "gas or induction?").
  const stage = plan.stage === "discover" && Number(plan.shopper?.people) > 0 && /cooker/i.test(`${plan.shopper?.for ?? ""} ${plan.searches?.map((x) => x.query).join(" ") ?? ""}`) && !/induction cooktop|rice cooker/i.test(plan.shopper?.for ?? "") ? "choose" : plan.stage;
  const step = stage === "objection" ? OBJECTION[plan.objection] ?? OBJECTION.doubt : STEP[stage];
  const lines = [shopperLine(plan.shopper, said), step ? `SALES STEP: ${step}${voice ? " It's a voice call: say it in at most 3 short sentences." : ""}` : ""].filter(Boolean);
  return lines.length ? `(${lines.join("\n")})` : "";
}

// Delivery and payment terms as the store's own pages state them, for the
// salesperson to use when closing. Read from the scraped pages, so a change
// on the website shows up after the weekly scrape.
export function storeOffers(index) {
  const out = new Set();
  for (const d of index.docs) {
    if (d.kind === "product" || !d.text) continue;
    // A sentence ends before a capital letter, so "Rs. 500" stays whole.
    for (const sentence of d.text.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
      if (/free (delivery|shipping)|cash on delivery/i.test(sentence) && !/\?$/.test(sentence.trim()) && sentence.length < 260) out.add(sentence.trim());
    }
  }
  return [...out].slice(0, 4).join(" ");
}

// The style comparison: with STYLE_TEST=on, half the shoppers (by visitor id)
// get the sales engine and half the plain assistant, so the pilot report can
// compare cart adds. Off (the default), everyone gets the sales engine.
export function styleFor(visitor) {
  if (process.env.STYLE_TEST !== "on" || !visitor) return "engine";
  return crypto.createHash("sha1").update(String(visitor)).digest()[0] % 2 ? "engine" : "plain";
}
