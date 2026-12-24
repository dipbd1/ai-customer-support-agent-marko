import type { Language, Order, OrderStatus } from "./types.ts";

/**
 * Every sentence the agent can send, in the three languages customers use.
 * The model never writes to a customer, so it cannot invent a policy or leak an
 * order. Policy wording is not here: it lives in the policies table.
 */
const TEXT = {
  greeting: {
    en: "Hello! I can help with your orders: status, cancelling, changing the address and refunds. What do you need?",
    bn: "আসসালামু আলাইকুম! আপনার অর্ডারের অবস্থা, বাতিল, ঠিকানা পরিবর্তন ও রিফান্ডের বিষয়ে সাহায্য করতে পারি। কী দরকার বলুন।",
    banglish: "Hello! Apnar order er status, cancel, address change ar refund niye help korte pari. Ki dorkar bolun.",
  },
  out_of_scope: {
    en: "I can only help with your own orders and our store policies. If you need something else, ask for a person and I'll pass you on.",
    bn: "আমি শুধু আপনার নিজের অর্ডার ও আমাদের পলিসি নিয়ে সাহায্য করতে পারি। অন্য কিছু লাগলে বলুন, একজন প্রতিনিধির কাছে পাঠিয়ে দেব।",
    banglish: "Ami shudhu apnar nijer order ar amader policy niye help korte pari. Onno kichu lagle bolun, ekjon manusher kache pathiye debo.",
  },
  own_orders_only: {
    en: "I can only share orders placed with the number you are messaging from.",
    bn: "আপনি যে নম্বর থেকে মেসেজ করছেন, শুধু সেই নম্বরের অর্ডারের তথ্য দিতে পারি।",
    banglish: "Apni je number theke message korchen, shudhu shei number er order er info dite pari.",
  },
  no_orders: {
    en: "I can't find any order with us for this number. If you ordered with another number, please message from that one.",
    bn: "এই নম্বরে আমাদের কাছে কোনো অর্ডার পাইনি। অন্য নম্বর দিয়ে অর্ডার করে থাকলে সেই নম্বর থেকে মেসেজ করুন।",
    banglish: "Ei number e amader kache kono order pai nai. Onno number diye order korle shei number theke message korun.",
  },
  not_found: {
    en: "I can't find {order} for this number. Please check the order ID, or message from the number you ordered with.",
    bn: "এই নম্বরে {order} পাইনি। অর্ডার নম্বরটি দেখে নিন, অথবা যে নম্বর দিয়ে অর্ডার করেছেন সেখান থেকে মেসেজ করুন।",
    banglish: "Ei number e {order} pai nai. Order ID ta check korun, ba je number diye order korechen shekhan theke message korun.",
  },
  which_order: {
    en: "Which order do you mean? Please send the order ID.\n{orders}",
    bn: "কোন অর্ডারটির কথা বলছেন? অর্ডার নম্বরটি পাঠান।\n{orders}",
    banglish: "Kon order tar kotha bolchen? Order ID ta pathan.\n{orders}",
  },
  order_list: {
    en: "Your orders with us:\n{orders}",
    bn: "আমাদের কাছে আপনার অর্ডার:\n{orders}",
    banglish: "Amader kache apnar order:\n{orders}",
  },
  order_status: {
    en: "Your order: {orders}.",
    bn: "আপনার অর্ডার: {orders}।",
    banglish: "Apnar order: {orders}.",
  },
  order_status_unknown: {
    en: "I found {order} ({item}), but our record doesn't show its status. I've asked our team to check, and a person will contact you.",
    bn: "{order} ({item}) পেয়েছি, কিন্তু আমাদের রেকর্ডে এর বর্তমান অবস্থা নেই। আমাদের টিমকে দেখতে বলেছি, একজন প্রতিনিধি যোগাযোগ করবেন।",
    banglish: "{order} ({item}) peyechi, kintu amader record e er status nai. Team ke check korte bolechi, ekjon apnar shathe jogajog korbe.",
  },
  delivery_unknown: {
    en: "I don't have an exact delivery date for it.",
    bn: "ডেলিভারির সঠিক তারিখ আমার কাছে নেই।",
    banglish: "Delivery er exact date amar kache nai.",
  },
  cancelled: {
    en: "{order} ({item}) is cancelled.",
    bn: "{order} ({item}) বাতিল করা হয়েছে।",
    banglish: "{order} ({item}) cancel kora hoyeche.",
  },
  already_cancelled: {
    en: "{order} ({item}) is already cancelled.",
    bn: "{order} ({item}) আগেই বাতিল করা হয়েছে।",
    banglish: "{order} ({item}) age thekei cancel kora ache.",
  },
  cancel_too_late: {
    en: "I can't cancel this order now: {orders}.",
    bn: "এই অর্ডারটি এখন আর বাতিল করা যাবে না: {orders}।",
    banglish: "Ei order ta ekhon ar cancel kora jabe na: {orders}.",
  },
  address_changed: {
    en: "The delivery address for {order} is now: {address}",
    bn: "{order} এর ডেলিভারি ঠিকানা এখন: {address}",
    banglish: "{order} er delivery address ekhon: {address}",
  },
  address_needed: {
    en: "Please send the full new address for {order}.",
    bn: "{order} এর জন্য সম্পূর্ণ নতুন ঠিকানাটি পাঠান।",
    banglish: "{order} er jonno puro notun address ta pathan.",
  },
  address_too_late: {
    en: "I can't change the address on this order now: {orders}.",
    bn: "এই অর্ডারের ঠিকানা এখন আর পরিবর্তন করা যাবে না: {orders}।",
    banglish: "Ei order er address ekhon ar change kora jabe na: {orders}.",
  },
  refund_requested: {
    en: "I've recorded your refund request for {order} ({item}, BDT {amount}). A person on our team will review it. You don't need to ask again.",
    bn: "{order} ({item}, {amount} টাকা) এর রিফান্ডের অনুরোধ নেওয়া হয়েছে। আমাদের একজন প্রতিনিধি এটি দেখবেন। আবার জানানোর দরকার নেই।",
    banglish: "{order} ({item}, BDT {amount}) er refund request neya hoyeche. Amader team er ekjon eta dekhbe. Abar bolar dorkar nai.",
  },
  refund_photo: {
    en: "They need a photo of the damage before they can approve it, so please keep one ready. They will contact you for it.",
    bn: "অনুমোদনের আগে ক্ষতির একটি ছবি লাগবে, তাই একটি ছবি তুলে রাখুন। ছবির জন্য তাঁরা আপনার সঙ্গে যোগাযোগ করবেন।",
    banglish: "Approve korar age damage er ekta photo lagbe, tai ekta photo tule rakhun. Photo r jonno tara apnar shathe jogajog korbe.",
  },
  refund_waiting: {
    en: "The refund of BDT {amount} for {order} is waiting for a person on our team to approve it. You don't need to ask again.",
    bn: "{order} এর {amount} টাকা রিফান্ড আমাদের প্রতিনিধির অনুমোদনের অপেক্ষায় আছে। আবার জানানোর দরকার নেই।",
    banglish: "{order} er BDT {amount} refund amader team er approval er opekkhay ache. Abar bolar dorkar nai.",
  },
  refund_processing: {
    en: "The refund of BDT {amount} for {order} is being processed.",
    bn: "{order} এর {amount} টাকা রিফান্ড প্রক্রিয়াধীন আছে।",
    banglish: "{order} er BDT {amount} refund process hocche.",
  },
  refund_done: {
    en: "The refund of BDT {amount} for {order} has been sent.",
    bn: "{order} এর {amount} টাকা রিফান্ড পাঠানো হয়েছে।",
    banglish: "{order} er BDT {amount} refund pathano hoyeche.",
  },
  refund_attention: {
    en: "Our team is checking the refund for {order}, and a person will contact you.",
    bn: "আমাদের টিম {order} এর রিফান্ডটি যাচাই করছে, একজন প্রতিনিধি যোগাযোগ করবেন।",
    banglish: "Amader team {order} er refund ta check korche, ekjon apnar shathe jogajog korbe.",
  },
  refund_rejected: {
    en: "The refund request for {order} was not approved. If you disagree, ask for a person.",
    bn: "{order} এর রিফান্ডের অনুরোধ অনুমোদিত হয়নি। আপত্তি থাকলে প্রতিনিধির সঙ্গে কথা বলতে চান বলে জানান।",
    banglish: "{order} er refund request approve hoy nai. Apotti thakle bolun, ekjon manusher kache pathiye debo.",
  },
  refund_nothing_paid: {
    en: "{order} is cash on delivery and has not been paid for, so there is nothing to refund.",
    bn: "{order} ক্যাশ অন ডেলিভারি অর্ডার, এখনো টাকা দেওয়া হয়নি, তাই রিফান্ডের কিছু নেই।",
    banglish: "{order} cash on delivery order, ekhono taka deya hoy nai, tai refund er kichu nai.",
  },
  refund_cancel_first: {
    en: "{order} ({item}) has not shipped yet. If you want your money back, reply \"cancel {order}\" and I'll cancel it and start the refund.",
    bn: "{order} ({item}) এখনো পাঠানো হয়নি। টাকা ফেরত চাইলে \"cancel {order}\" লিখে পাঠান, আমি অর্ডার বাতিল করে রিফান্ড শুরু করব।",
    banglish: "{order} ({item}) ekhono ship hoy nai. Taka ferot chaile \"cancel {order}\" likhe pathan, ami order cancel kore refund shuru korbo.",
  },
  refund_ask_reason: {
    en: "What is wrong with {order} ({item})? For example: damaged, expired or the wrong item.",
    bn: "{order} ({item}) এ কী সমস্যা হয়েছে? যেমন: নষ্ট, মেয়াদোত্তীর্ণ, বা ভুল পণ্য।",
    banglish: "{order} ({item}) te ki problem? Jemon: noshto, expired, ba bhul product.",
  },
  refund_not_allowed: {
    en: "I can't take {order} ({item}) back for a refund.",
    bn: "{order} ({item}) ফেরত নিয়ে রিফান্ড দেওয়া সম্ভব নয়।",
    banglish: "{order} ({item}) ferot niye refund deya shombhob na.",
  },
  handover: {
    en: "I've passed your message to our team. A person will contact you on this number.",
    bn: "আপনার মেসেজ আমাদের টিমের কাছে পাঠিয়েছি। একজন প্রতিনিধি এই নম্বরে যোগাযোগ করবেন।",
    banglish: "Apnar message amader team er kache pathiyechi. Ekjon ei number e apnar shathe jogajog korbe.",
  },
  handover_order: {
    en: "A person needs to decide this for {order}. I've passed it to our team, and they will contact you on this number. Nothing has been changed yet.",
    bn: "{order} এর এই বিষয়টি একজন প্রতিনিধিকে দেখতে হবে। আমাদের টিমের কাছে পাঠিয়েছি, তাঁরা এই নম্বরে যোগাযোগ করবেন। এখনো কিছু পরিবর্তন করা হয়নি।",
    banglish: "{order} er ei bishoy ta ekjon manush ke dekhte hobe. Amader team er kache pathiyechi, tara ei number e jogajog korbe. Ekhono kichu change kora hoy nai.",
  },
  handover_data: {
    en: "Our record for {order} is incomplete, so I can't change it safely. I've passed it to our team, and a person will contact you on this number.",
    bn: "{order} এর তথ্য আমাদের রেকর্ডে অসম্পূর্ণ, তাই আমি নিরাপদে কিছু পরিবর্তন করতে পারছি না। টিমের কাছে পাঠিয়েছি, একজন প্রতিনিধি এই নম্বরে যোগাযোগ করবেন।",
    banglish: "{order} er record incomplete, tai ami safely kichu change korte parchi na. Team er kache pathiyechi, ekjon ei number e jogajog korbe.",
  },
  no_policy: {
    en: "I don't have an approved answer to that. I've passed your question to our team, and a person will contact you on this number.",
    bn: "এই প্রশ্নের অনুমোদিত উত্তর আমার কাছে নেই। আপনার প্রশ্নটি টিমের কাছে পাঠিয়েছি, একজন প্রতিনিধি এই নম্বরে যোগাযোগ করবেন।",
    banglish: "Ei proshner approved uttor amar kache nai. Team er kache pathiyechi, ekjon ei number e jogajog korbe.",
  },
  model_unavailable: {
    en: "We have your message. I can't read it automatically right now, so a person will reply on this number. Nothing has been changed on your orders.",
    bn: "আপনার মেসেজ পেয়েছি। এই মুহূর্তে স্বয়ংক্রিয়ভাবে পড়তে পারছি না, তাই একজন প্রতিনিধি এই নম্বরে উত্তর দেবেন। আপনার অর্ডারে কোনো পরিবর্তন করা হয়নি।",
    banglish: "Apnar message peyechi. Ei muhurte automatic bhabe porte parchi na, tai ekjon ei number e reply debe. Apnar order e kichu change kora hoy nai.",
  },
  waiting_for_earlier: {
    en: "We have this message, but an earlier one from you is still on its way. I'll handle them in the order you sent them.",
    bn: "এই মেসেজটি পেয়েছি, কিন্তু আপনার আগের একটি মেসেজ এখনো আসেনি। যে ক্রমে পাঠিয়েছেন সেই ক্রমেই দেখব।",
    banglish: "Ei message ta peyechi, kintu apnar ager ekta message ekhono asche. Je order e pathiyechen shei order e dekhbo.",
  },
  still_working: {
    en: "We have your message and are still working on it.",
    bn: "আপনার মেসেজ পেয়েছি, এখনো কাজ চলছে।",
    banglish: "Apnar message peyechi, ekhono kaj cholche.",
  },
} satisfies Record<string, Record<Language, string>>;

export type ReplyKey = keyof typeof TEXT;

export type ReplyPart =
  | { key: ReplyKey; params?: Record<string, string>; orders?: Order[] }
  /** Approved wording from the policy version in force. */
  | { key: "policy"; text: string };

const STATUS_TEXT: Record<Language, Record<OrderStatus | "unknown", string>> = {
  en: {
    placed: "placed, not packed yet", packed: "packed, not shipped yet", shipped: "shipped",
    delivered: "delivered", cancelled: "cancelled", unknown: "status being checked",
  },
  bn: {
    placed: "অর্ডার নেওয়া হয়েছে", packed: "প্যাক করা হয়েছে", shipped: "পাঠানো হয়েছে",
    delivered: "ডেলিভারি হয়েছে", cancelled: "বাতিল", unknown: "অবস্থা যাচাই করা হচ্ছে",
  },
  banglish: {
    placed: "order neya hoyeche", packed: "pack kora hoyeche", shipped: "ship hoye geche",
    delivered: "delivery hoye geche", cancelled: "cancel", unknown: "status check kora hocche",
  },
};

const MAX_LISTED = 10;

function orderLine(order: Order, language: Language): string {
  return `${order.orderId}, ${order.item} x${order.qty}, ${STATUS_TEXT[language][order.status ?? "unknown"]}`;
}

/** Joins the parts into one message. Repeated sentences are sent once. */
export function renderReply(parts: ReplyPart[], language: Language): string {
  const sentences = parts.map((part) => {
    if ("text" in part) return part.text;
    const params: Record<string, string> = { ...part.params };
    if (part.orders) {
      params.orders = part.orders.slice(0, MAX_LISTED).map((o) => orderLine(o, language)).join("\n");
    }
    // One pass, so customer text placed in {address} is never treated as a template.
    return TEXT[part.key][language].replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? "");
  });
  return [...new Set(sentences)].join("\n");
}
