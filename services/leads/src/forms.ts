/** One question on a form. Labels in English and Bangla (SRS §6.1). */
export interface FormField {
  key: string;
  type: "text" | "tel" | "email" | "date" | "number" | "select" | "textarea";
  label: { en: string; bn: string };
  required: boolean;
  options?: { value: string; label: { en: string; bn: string } }[];
}

/** Shown next to the tick box and stored word for word with each lead, in the language it was shown in. */
export const CONSENT_TEXT = {
  en: "I agree that this agency may contact me by phone, WhatsApp or email about my enquiry.",
  bn: "আমার জিজ্ঞাসার বিষয়ে এই এজেন্সি ফোন, WhatsApp বা ইমেইলে যোগাযোগ করতে পারবে — এতে আমি সম্মত।",
} as const;

/** Every new agency starts with this enquiry form (FR-1.1, FR-3.4); the form builder edits it later. */
export const DEFAULT_ENQUIRY: { slug: string; title: string; fields: FormField[] } = {
  slug: "enquiry",
  title: "Event enquiry",
  fields: [
    { key: "name", type: "text", required: true, label: { en: "Your name", bn: "আপনার নাম" } },
    {
      key: "phone",
      type: "tel",
      required: true,
      label: { en: "Mobile number (WhatsApp)", bn: "মোবাইল নম্বর (WhatsApp)" },
    },
    { key: "email", type: "email", required: false, label: { en: "Email (optional)", bn: "ইমেইল (ঐচ্ছিক)" } },
    {
      key: "eventType",
      type: "select",
      required: true,
      label: { en: "What are you planning?", bn: "কী আয়োজন করছেন?" },
      options: [
        { value: "wedding", label: { en: "Wedding", bn: "বিয়ে" } },
        { value: "holud", label: { en: "Gaye holud", bn: "গায়ে হলুদ" } },
        { value: "corporate", label: { en: "Corporate event", bn: "কর্পোরেট ইভেন্ট" } },
        { value: "birthday", label: { en: "Birthday", bn: "জন্মদিন" } },
        { value: "other", label: { en: "Something else", bn: "অন্য কিছু" } },
      ],
    },
    { key: "eventDate", type: "date", required: false, label: { en: "Event date", bn: "ইভেন্টের তারিখ" } },
    { key: "guests", type: "number", required: false, label: { en: "Number of guests", bn: "অতিথির সংখ্যা" } },
    { key: "message", type: "textarea", required: false, label: { en: "Anything else?", bn: "আর কিছু জানাতে চান?" } },
  ],
};
