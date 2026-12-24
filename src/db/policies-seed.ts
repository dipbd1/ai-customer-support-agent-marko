import type { PolicyRules, PolicyTexts } from "../core/policy.ts";

/**
 * The client's three policy files, turned into rules and approved wording.
 * Source text: data/policies/*.md. Later versions are added on the policy page,
 * not here.
 */
interface SeedPolicy {
  brand: string;
  version: number;
  effectiveFrom: string;
  rules: PolicyRules;
  texts: PolicyTexts;
}

const auroraRefundTime: PolicyTexts["refund_time"] = {
  en: "Refunds go to the original payment method in 5-7 working days.",
  bn: "রিফান্ড মূল পেমেন্ট মাধ্যমে ৫-৭ কার্যদিবসের মধ্যে পাঠানো হয়।",
  banglish: "Refund original payment method e 5-7 working day er moddhe jay.",
};
const auroraDamaged: PolicyTexts["damaged"] = {
  en: "Damaged items get a full refund or an exchange. A photo is required.",
  bn: "নষ্ট পণ্যের জন্য সম্পূর্ণ রিফান্ড বা এক্সচেঞ্জ দেওয়া হয়। ছবি লাগবে।",
  banglish: "Damaged item er jonno full refund ba exchange deya hoy. Photo lagbe.",
};
/** The Aurora policy says nothing about cancelling or changing an address, so those stay null. */
const auroraSilent = { cancel: { prepaid: null, cod: null }, addressChange: null };

export const SEED_POLICIES: SeedPolicy[] = [
  {
    brand: "aurora",
    version: 1,
    effectiveFrom: "2026-03-01T00:00:00+06:00",
    rules: {
      returns: { accepted: true, days: 7, saleDays: null },
      saleItems: [],
      damaged: { photoRequired: true, reportWithinHours: null },
      ...auroraSilent,
    },
    texts: {
      returns: {
        en: "You can return an item within {{returnDays}} days of delivery, unworn and with its tags.",
        bn: "ডেলিভারির {{returnDays}} দিনের মধ্যে পণ্য ফেরত দেওয়া যাবে, অব্যবহৃত ও ট্যাগসহ।",
        banglish: "Delivery r {{returnDays}} diner moddhe return kora jabe, unworn ar tag shoho.",
      },
      refund_time: auroraRefundTime,
      damaged: auroraDamaged,
    },
  },
  {
    brand: "aurora",
    version: 2,
    effectiveFrom: "2026-11-15T00:00:00+06:00",
    rules: {
      returns: { accepted: true, days: 10, saleDays: 3 },
      saleItems: [{ word: "saree", months: [12] }],
      damaged: { photoRequired: true, reportWithinHours: null },
      ...auroraSilent,
    },
    texts: {
      returns: {
        en: "You can return an item within {{returnDays}} days of delivery, or within {{saleReturnDays}} days if it is a sale item. It must be unworn and have its tags. Sarees are sale items during December.",
        bn: "ডেলিভারির {{returnDays}} দিনের মধ্যে পণ্য ফেরত দেওয়া যাবে, সেল আইটেম হলে {{saleReturnDays}} দিনের মধ্যে। পণ্য অব্যবহৃত ও ট্যাগসহ হতে হবে। ডিসেম্বরে শাড়ি সেল আইটেম।",
        banglish: "Delivery r {{returnDays}} diner moddhe return kora jabe, sale item hole {{saleReturnDays}} diner moddhe. Item unworn ar tag shoho hote hobe. December e saree sale item.",
      },
      refund_time: auroraRefundTime,
      damaged: auroraDamaged,
    },
  },
  {
    brand: "bytekart",
    version: 1,
    effectiveFrom: "2026-10-10T00:00:00+06:00",
    rules: {
      returns: { accepted: true, days: 7, saleDays: null },
      saleItems: [],
      damaged: { photoRequired: false, reportWithinHours: null },
      cancel: { prepaid: ["placed", "packed"], cod: ["placed", "packed"] },
      addressChange: ["placed", "packed"],
    },
    texts: {
      returns: {
        en: "Returns are accepted within {{returnDays}} days, sealed box only, except for units that are dead on arrival.",
        bn: "{{returnDays}} দিনের মধ্যে ফেরত নেওয়া হয়, শুধু সিল করা বক্স। তবে পণ্য শুরু থেকেই অচল হলে এই শর্ত নেই।",
        banglish: "{{returnDays}} diner moddhe return neya hoy, shudhu sealed box. Tobe dead-on-arrival unit hole ei shorto nai.",
      },
      warranty: {
        en: "The warranty is the brand warranty printed on the box. I can't state a duration.",
        bn: "ওয়ারেন্টি হলো বক্সে ছাপানো ব্র্যান্ড ওয়ারেন্টি। আমি মেয়াদ বলতে পারছি না।",
        banglish: "Warranty holo box e print kora brand warranty. Ami duration bolte parchi na.",
      },
      cancellation: {
        en: "An order can be cancelled until it is shipped. After shipping, you can refuse the delivery or request a return.",
        bn: "পাঠানোর আগ পর্যন্ত অর্ডার বাতিল করা যায়। পাঠানোর পর আপনি ডেলিভারি না নিতে পারেন বা ফেরতের অনুরোধ করতে পারেন।",
        banglish: "Ship howar age porjonto order cancel kora jay. Ship howar por apni delivery refuse korte paren ba return request korte paren.",
      },
      address_change: {
        en: "The address can only be changed before shipping.",
        bn: "শুধু পাঠানোর আগে ঠিকানা পরিবর্তন করা যায়।",
        banglish: "Shudhu ship howar age address change kora jay.",
      },
    },
  },
  {
    brand: "greenleaf",
    version: 1,
    effectiveFrom: "2026-09-01T00:00:00+06:00",
    rules: {
      returns: { accepted: false, days: null, saleDays: null },
      saleItems: [],
      damaged: { photoRequired: false, reportWithinHours: 24 },
      cancel: { prepaid: null, cod: ["placed", "packed", "shipped"] },
      addressChange: null,
    },
    texts: {
      returns: {
        en: "Food items cannot be returned. Damaged or expired items are refunded if reported within {{reportWithinHours}} hours.",
        bn: "খাদ্যপণ্য ফেরত নেওয়া হয় না। নষ্ট বা মেয়াদোত্তীর্ণ পণ্য {{reportWithinHours}} ঘণ্টার মধ্যে জানালে রিফান্ড দেওয়া হয়।",
        banglish: "Food item return neya hoy na. Damaged ba expired item {{reportWithinHours}} ghontar moddhe janale refund deya hoy.",
      },
      damaged: {
        en: "Damaged or expired items are refunded if reported within {{reportWithinHours}} hours.",
        bn: "নষ্ট বা মেয়াদোত্তীর্ণ পণ্য {{reportWithinHours}} ঘণ্টার মধ্যে জানালে রিফান্ড দেওয়া হয়।",
        banglish: "Damaged ba expired item {{reportWithinHours}} ghontar moddhe janale refund deya hoy.",
      },
      delivery_time: {
        en: "Delivery takes 2-3 days in Dhaka and 4-6 days outside Dhaka.",
        bn: "ঢাকায় ডেলিভারি হতে ২-৩ দিন, ঢাকার বাইরে ৪-৬ দিন লাগে।",
        banglish: "Dhaka te delivery te 2-3 din, Dhakar baire 4-6 din lage.",
      },
      cancellation: {
        en: "Cash on delivery orders can be cancelled any time before delivery.",
        bn: "ক্যাশ অন ডেলিভারি অর্ডার ডেলিভারির আগে যেকোনো সময় বাতিল করা যায়।",
        banglish: "Cash on delivery order delivery r age jekono shomoy cancel kora jay.",
      },
    },
  },
];
