/**
 * Wording for the policy documents rendered by `app/legal/[slug]/page.tsx`.
 *
 * Drafting rules followed here (keep them when editing):
 *  - Plain language. No promise that the software or the business cannot keep.
 *  - No invented fact: no time window, fee, rate, licence number or contact
 *    detail appears unless it exists in the product or was given by the owner.
 *  - Nothing here removes a right that Indian law does not allow to be removed.
 *  - Owner decisions that are still open are listed in `ownerDecisions` and are
 *    shown on the page, so a reader is never misled by a silent gap.
 */
export type PolicySection = { title: string; paragraphs?: string[]; bullets?: string[] };
export type PolicyContent = {
  intro: string;
  sections: PolicySection[];
  /** Remaining owner/reviewer decisions before this version can be treated as final. */
  ownerDecisions?: string[];
  /** Other policies a reader of this one usually needs. */
  related?: string[];
};

export const POLICY_CONTENT: Record<string, PolicyContent> = {
  'damaged-goods': {
    intro: 'What to do when goods arrive damaged, short, wrong, expired or not as described. This procedure works together with the Cancellation, Return and Refund Policy.',
    sections: [
      {
        title: 'Check the goods at delivery',
        paragraphs: [
          'Delivery is completed with a one-time password (OTP) that only you receive. Please count and inspect the goods before you share the OTP with the delivery person.',
          'If any item is missing or visibly damaged, tell the delivery person before the delivery is completed. They record the missing or damaged quantity against each item, and the delivery is saved as a partial delivery.',
        ],
      },
      {
        title: 'What happens for a shortfall recorded at the door',
        paragraphs: [
          'You pay only for the goods actually delivered. The amount to collect is recalculated from the quantities recorded.',
          'If Coins were applied to goods that were not delivered, the value of that shortfall is credited back to your Coins balance. The system calculates this amount from the recorded quantities; it cannot be typed in by the delivery person.',
        ],
      },
      {
        title: 'Problems found after delivery',
        paragraphs: [
          'Raise a return request from the order page, or contact us using the details below. Each delivered order shows the last date for raising a return request in the app. If that date has passed, you can still contact us: an internal deadline does not take away a remedy the law gives you.',
          'Tell us the order number, the product, the quantity affected and what is wrong. Photographs of the product, the batch number and the outer carton help us act quickly and trace the batch. A missing photograph does not by itself defeat a valid complaint.',
        ],
        bullets: [
          'Damaged in transit or leaking.',
          'Wrong product, wrong variant or wrong quantity.',
          'Expired, or past its “use before” date when delivered.',
          'Seal broken, label missing or label does not match the listing.',
          'Suspected counterfeit or not genuine.',
        ],
      },
      {
        title: 'How we resolve it',
        paragraphs: [
          'After checking the complaint we will offer the remedy that fits the problem: replacement, collection of the goods with a refund, or a price adjustment. Every product here is sold by an independent seller named on the order, so the complaint is handled with the seller of the goods that caused it and followed up to a conclusion; see the Marketplace Disclaimer.',
          'Please keep the product, its packaging and the invoice until the complaint is closed. Do not use or resell a product you believe is unsafe or not genuine.',
          'Opened or used cosmetics and personal-care products are not accepted back for a change of mind, for hygiene reasons. This does not apply where the product is defective, damaged, wrong, expired or not genuine.',
        ],
      },
    ],
    ownerDecisions: [
      'Confirm the return-request window (the software default is 7 days from delivery; it is not yet set by the owner).',
      'Confirm how refunds for Cash on Delivery orders are paid (Coins credit, bank transfer or cash) and the time taken.',
    ],
    related: ['returns', 'shipping', 'grievance', 'marketplace-disclaimer'],
  },

  'seller-agreement': {
    intro: 'This page explains the agreement a seller accepts before selling here, and why it is not a signup you can complete. It is shown for transparency, not as terms the public can accept.',
    sections: [
      {
        title: 'There is no public seller programme',
        paragraphs: [
          'Maha Bazar by Maharani is a marketplace, and each seller on it is an independent, separately verified business. That does not mean anyone can sign up: seller accounts are created only by invitation from the platform.',
          'Because a seller cannot register itself, there is no seller application and no seller agreement offered to the public through this website.',
        ],
      },
      {
        title: 'What a seller accepts before trading',
        paragraphs: [
          'An invited seller’s owner must accept the current Seller Agreement before any of its offers can be published, and the platform will not publish an offer otherwise.',
          'The seller must also complete its own evidence review covering business identity, registered address, contact details, product-source evidence and settlement arrangements. A seller that has not completed that review cannot list or sell anything, and the platform’s systems refuse its offers and its order lines.',
          'The duties a seller carries are described where they apply: the Marketplace Disclaimer explains who sells and who operates the platform, the Product Authenticity and Safety Policy explains what a seller promises about its goods, and the Grievance Redressal Policy explains how a complaint is handled.',
        ],
      },
      {
        title: 'Historical seller records',
        paragraphs: [
          'Records of any earlier seller arrangement are retained securely for audit and dispute handling. They do not create any ability to register as a seller, and they are never shown publicly.',
        ],
      },
    ],
    related: ['marketplace-disclaimer', 'product-safety', 'grievance', 'suspension-termination'],
  },

  'retailer-terms': {
    intro: 'Additional terms for shops and wholesale buyers. They apply together with the general Terms and Conditions.',
    sections: [
      {
        title: 'Who can buy',
        paragraphs: [
          'This website serves retailers and wholesale buyers in the areas we deliver to. An account is reviewed before it can place orders. Please give true shop details, including the shop name, address, mobile number and, if you are registered, your GSTIN.',
          'You are responsible for orders placed from your account. Keep your password private and tell us at once if you think someone else has used your account.',
        ],
      },
      {
        title: 'Prices and your pricing category',
        paragraphs: [
          'Prices, pack sizes, minimum quantities and any quantity slabs are shown before you confirm an order. The price that applies is the one shown at checkout for your account.',
          'Your account may be placed in a pricing category by our team. A category is not a paid membership: there is no fee, no subscription and no renewal. We may change a category, and the change applies to orders placed after it.',
        ],
      },
      {
        title: 'Payment',
        paragraphs: [
          'The customer pays AJAY GENERAL directly by Cash on Delivery. Any Coins balance applied is shown at checkout, and the remaining amount is payable to the seller or its authorized delivery representative when you accept the goods. Pay only against the order shown in the app, and never share your delivery OTP before you have checked the goods.',
        ],
      },
      {
        title: 'Resale',
        bullets: [
          'Sell the goods in their original, unopened packs, with the label intact.',
          'Do not sell above the MRP printed on the pack.',
          'Do not sell goods after the “use before” or expiry date. Store goods as the label directs.',
          'If we tell you about a recall or a safety problem with a batch, stop selling it and follow our instructions.',
        ],
      },
      {
        title: 'Your rights as a business buyer',
        paragraphs: [
          'Some consumer-protection laws apply only to people who buy for personal use and may not apply to goods bought for resale. Whatever the legal position, the complaint, return and grievance procedures published on this website are open to every buyer.',
        ],
      },
    ],
    ownerDecisions: [
      'Whether credit terms are offered to any retailer (this document assumes Cash on Delivery only).',
      'Minimum order value, if any.',
    ],
    related: ['terms', 'returns', 'damaged-goods', 'coins-loyalty', 'gst-pricing-invoice'],
  },

  'marketplace-disclaimer': {
    intro: 'Maha Bazar by Maharani is a marketplace. Several independent sellers trade here, each responsible for its own goods. This page explains who sells, who operates the platform, and who you pay.',
    sections: [
      {
        title: 'Several independent sellers, one platform',
        paragraphs: [
          'Each product on this website is sold by the seller named against it. A seller is an independent business. It is not a branch, agent or employee of Maha Bazar by Maharani, and being listed here does not make it or its business associated with the platform beyond the listing itself.',
          'Maha Bazar by Maharani is the separate customer-facing platform identity. It is not the seller, stockist or product owner of the goods.',
          'An order can contain goods from more than one seller. Where it does, each part of the order is that seller’s own sale, and the seller named against each line is responsible for that line.',
        ],
      },
      {
        title: 'How a seller is allowed to trade here',
        paragraphs: [
          'A seller may list and sell only after the platform has reviewed that seller’s own business identity, address, contact details, product-source evidence and settlement arrangements, and approved them.',
          'Every product must separately hold its own approved compliance review before it can be sold. One seller’s approval never covers another seller’s goods, and one product’s approval never covers another product.',
          'A seller cannot register itself. Seller accounts are created only by invitation from the platform, and a seller cannot approve itself or another seller.',
        ],
      },
      {
        title: 'What the platform does, and what the seller does',
        paragraphs: [
          'Maha Bazar by Maharani provides the website, the catalogue, the shopping interface and the order-request facility. It does not purchase or own product inventory and does not independently sell products.',
          'The seller of the goods is responsible for its own stock, product accuracy, accepting or rejecting an order, packing, delivery, fulfilment, refunds and the seller obligations that apply to the goods it sells.',
        ],
      },
      {
        title: 'Paying for an order',
        paragraphs: [
          'Payment is made directly to the seller of the goods, not to Maha Bazar. No payment gateway operates on this website and Maha Bazar does not collect, hold or settle buyer payments.',
          'Any amount remaining after any Coins you have are applied is collected on delivery of the goods by the seller supplying them.',
        ],
      },
      {
        title: 'What we do not do',
        paragraphs: [
          'We do not manufacture any product sold here. We do not make any health, medical or treatment claim for any product. Always read the label on the pack before using or reselling a product.',
          'This page does not limit any liability that the law places on a seller, and it does not limit your right to complain to us about any order placed on this website.',
        ],
      },
    ],
    ownerDecisions: [
      'Confirm, once the platform operator is published, the exact legal description of the platform’s role that the operator will stand behind. Until then no operator is named anywhere on this website.',
    ],
    related: ['product-safety', 'grievance', 'coins-loyalty', 'business-disclosure'],
  },

  'gst-pricing-invoice': {
    intro: 'How prices and taxes are shown on this website and what invoice you receive.',
    sections: [
      {
        title: 'Prices',
        paragraphs: [
          'The price for each product, the pack size and the quantity are shown before you place an order, and the order summary shows the total payable. Any delivery or other charge is shown separately before you confirm.',
          'No product is sold above the Maximum Retail Price (MRP) printed on its pack. If a pack you receive shows a lower MRP than the price charged, tell us and we will correct it.',
          'If a price was shown wrongly because of an obvious error, we will contact you before dispatch and you may cancel the order without any charge.',
        ],
      },
      {
        title: 'Tax treatment is pending confirmation',
        paragraphs: [
          'The platform does not assert a GST registration status or a GST rate for any product. HSN declarations alone do not establish the applicable rate, and a product name is never used to infer one. Product tax fields are not evidence of a CA-confirmed tax determination.',
          'The owner declares that the seller issuer particulars and product-wise HSN/GST and CA/legal documents are on file. Until authorized reviewers inspect those records and record approval through the controlled process, the platform does not issue a GST tax invoice. Existing order amounts remain order records and must not be treated as evidence that a stated GST amount was correctly charged or reported.',
        ],
      },
      {
        title: 'Order records and tax invoices are different documents',
        paragraphs: [
          'An order confirmation records an order request. A seller payment confirmation records the seller’s own attestation that it received payment directly. Neither document is a tax invoice, a platform payment receipt, proof of GST registration, or an e-invoice acknowledgement.',
          'The seller of each line is the intended invoice issuer for that line, and it is named on the order. Maha Bazar by Maharani is the separate platform identity and is not the seller, stockist or product owner. Each seller’s registered address, GSTIN, invoice series and all mandatory particulars must be checked against that seller’s own records before statutory invoice issuance is enabled — one seller’s verified particulars are never used for another seller’s supply.',
          'The platform has no GSTN or e-invoice/IRP integration. It does not generate an IRN, e-invoice QR code, or acknowledgement.',
        ],
      },
    ],
    ownerDecisions: [
      'Owner declaration dated 5 December 2026: AJAY GENERAL’s GST registration, registered details and invoice numbering records are on file. Do not request resubmission; inspect the available records and separately record documentary verification.',
      'Owner declaration: product-wise HSN/GST records and CA/legal documents are on file. A qualified CA must inspect the written SKU/category schedule and record its conclusion; a database field or reference string is not the opinion.',
      'Owner declaration: TCS-related documents/decision are on file. A qualified CA must inspect the actual written determination and record applicability or non-applicability, rate/effective date and collection/reporting responsibility. This policy makes no TCS conclusion; direct customer payment alone is not determinative.',
      'Legal review of these policy terms before any Super Admin publishes them. The owner reports relevant legal documents are on file; no resubmission request is made.',
    ],
    related: ['terms', 'retailer-terms', 'seller-agreement', 'business-disclosure'],
  },

  'prohibited-products': {
    intro: 'This website is for cosmetics, personal-care and non-food FMCG goods only. The following may never be listed, whether by us or by a seller.',
    sections: [
      {
        title: 'Never allowed',
        bullets: [
          'Food and drink of any kind, including packaged food, snacks, beverages, baby food, edible oils, spices, confectionery, pan masala and health or nutrition supplements.',
          'Medicines and drugs, including anything that needs a prescription, and products that claim to prevent, treat or cure a disease.',
          'Tobacco, nicotine, e-cigarettes, alcohol and intoxicants.',
          'Counterfeit, replica, smuggled or stolen goods, and goods sold without the brand owner’s authority where that is required.',
          'Cosmetics that are not made by a licensed manufacturer or not lawfully imported, or that contain an ingredient that is not permitted.',
          'Expired, recalled, tampered, re-labelled, repacked or tester/“not for sale” goods.',
          'Goods without the label declarations required by law, or with an altered MRP.',
          'Hazardous, flammable or dangerous goods that cannot be carried safely, and any goods whose sale is prohibited by law.',
        ],
      },
      {
        title: 'How this is enforced',
        paragraphs: [
          'Every product category carries a compliance classification set by the Super Admin. Only categories classified as cosmetics or non-food FMCG can hold products for sale; the database rejects a product or seller offer placed in any other category.',
          'Seller offers are reviewed before they go live, and each decision is recorded with the reviewer and the reason.',
        ],
      },
      {
        title: 'Report a listing',
        paragraphs: [
          'If you see a product here that you believe is prohibited, unsafe or not genuine, tell us using the contact details below. We will review it, and remove it from sale while we check where there is a safety concern.',
        ],
      },
    ],
    related: ['product-safety', 'seller-agreement', 'ip-complaints', 'grievance'],
  },

  'ip-complaints': {
    intro: 'For brand owners and their authorised agents who believe a listing on this website infringes a trade mark, copyright or design, or is counterfeit.',
    sections: [
      {
        title: 'What to send us',
        bullets: [
          'Your name, organisation, address, phone number and email.',
          'The right you rely on (for example the registered trade mark and its registration number) and proof that you own it or are authorised to act.',
          'The exact listing: the product name as shown and the page link.',
          'Why you believe it infringes or is counterfeit.',
          'A statement that the information is true and that you are the owner or authorised by the owner.',
        ],
      },
      {
        title: 'What we do',
        paragraphs: [
          'We acknowledge the complaint, check it, and where it appears valid we remove or disable the listing. For a seller offer we inform the seller, who may reply with evidence such as purchase invoices or a brand authorisation.',
          'If the seller’s reply shows the goods are genuine and lawfully sold, the listing may be restored and we will tell you why. Repeated or serious infringement leads to suspension of the seller.',
          'We keep a record of each complaint and its outcome. Complaints that are knowingly false may be rejected and may lead to restriction of the complainant’s account.',
        ],
      },
      {
        title: 'Our own content',
        paragraphs: [
          'Product names, logos and pack images shown on this website belong to their respective owners and are used only to identify the goods offered for sale.',
        ],
      },
    ],
    related: ['prohibited-products', 'marketplace-disclaimer', 'grievance'],
  },

  'suspension-termination': {
    intro: 'When an account can be restricted or closed, and how a decision or dispute is handled. It applies to buyers and sellers.',
    sections: [
      {
        title: 'When we may restrict or close an account',
        bullets: [
          'False or unverifiable registration details or documents.',
          'Fraud, misuse of Coins, coupons or offers, or attempts to interfere with the website or other accounts.',
          'Repeated refusal of delivered orders or non-payment of Cash on Delivery orders without a valid reason.',
          'Abuse or threats towards our staff, delivery persons or other users.',
          'For sellers: unsafe, counterfeit, mislabelled or prohibited goods, or failure to respond to complaints.',
          'Where the law or an order of a court or authority requires it.',
        ],
      },
      {
        title: 'How we do it',
        paragraphs: [
          'Where it is safe to do so we tell you the reason and give you a chance to explain before a lasting restriction. Where there is a risk to buyers, to payments or to the security of the service, we may act first and tell you afterwards.',
          'Restriction decisions are recorded with the reason and the person who made them.',
        ],
      },
      {
        title: 'Closing your own account',
        paragraphs: [
          'A retailer can ask for account closure from Account → Security in the app, or by contacting us. Open orders, returns and amounts due are settled first.',
          'After closure we delete or anonymise personal data that we no longer need, and keep only what the law requires us to keep, such as invoices and tax and accounting records, for the period the law requires. See the Privacy Policy.',
        ],
      },
      {
        title: 'What continues after closure or suspension',
        paragraphs: [
          'Orders already delivered, complaints, returns, refunds due to you and payments due from you are not cancelled by a suspension or closure. A Coins balance that represents money refunded to you remains yours; ask us how it will be returned.',
        ],
      },
      {
        title: 'Disputes',
        paragraphs: [
          'Start with the Grievance Redressal Policy: most problems are settled there. If you are not satisfied with the outcome you may ask for it to be reviewed by the proprietor.',
          'These policies are governed by the laws of India. Nothing here stops you from approaching a consumer commission, court or authority that has jurisdiction under the law.',
        ],
      },
    ],
    ownerDecisions: [
      'How a remaining Coins balance is paid out when an account is closed.',
      'Whether disputes with sellers go to arbitration or to court, and the place — to be drafted by a lawyer.',
    ],
    related: ['grievance', 'privacy', 'seller-agreement', 'terms'],
  },

  cookies: {
    intro: 'This website stores a small amount of information on your device so that it can work. It does not use advertising cookies.',
    sections: [
      {
        title: 'What is stored and why',
        bullets: [
          'Sign-in session cookies: keep you signed in securely and protect your account. They are necessary; the website cannot work without them.',
          'Device storage for convenience: recently viewed products, recent searches, your product-comparison list and whether you dismissed a notice. This stays on your device and is not used to build an advertising profile.',
          'Offline app files: if you install the website as an app, your browser keeps copies of app files so pages load faster.',
        ],
      },
      {
        title: 'Usage statistics',
        paragraphs: [
          'We use Vercel Web Analytics to count page visits so that we can keep the website working well. According to its provider it does not use cookies and does not identify individual visitors. We do not use it for advertising.',
        ],
      },
      {
        title: 'What we do not use',
        paragraphs: [
          'No advertising cookies, no social-media tracking pixels and no sale of browsing data. If that ever changes, this notice will be updated first and, where the law requires consent, you will be asked before anything is stored.',
        ],
      },
      {
        title: 'Your choices',
        paragraphs: [
          'You can clear cookies and site data in your browser settings at any time. Clearing them signs you out and removes your recently viewed list. Blocking necessary cookies will stop sign-in from working.',
        ],
      },
    ],
    related: ['privacy'],
  },

  'coins-loyalty': {
    intro: 'Coins and loyalty points are two separate records on a customer account. This page explains each. There is no paid membership on this website.',
    sections: [
      {
        title: 'Coins',
        paragraphs: [
          'Coins are a promotional discount we may grant on your account. They are not money, not a deposit, not a payment balance and not refundable money. They have no cash value, they cannot be bought, and they are never withdrawn, transferred or cashed out.',
          'Coins are only ever granted as a promotion or as a correction — for example a goodwill adjustment, a refund for goods that were short or damaged at delivery, or a cancelled order on which Coins had been used. We never add Coins in exchange for a payment, and no amount of money paid anywhere can be converted into Coins.',
          'At checkout the available Coins may be applied to the order automatically, and the amount applied is shown before you confirm. The rest is paid by Cash on Delivery directly to the seller, Ajay General.',
          'Maha Bazar does not collect, hold or settle payments. There is no payment gateway and no wallet on this website, and nothing you pay reaches Maha Bazar. You pay Ajay General directly, on delivery, and Maha Bazar only records that the seller confirmed receiving it.',
          'Every Coins entry appears in your account ledger with the amount, the date and the reason, so a balance can never change without a matching entry you can see. A Coins credit is never funded by money received, and no cash, UPI, bank-transfer or cheque payment can create or increase Coins.',
          'If an order is cancelled or returned, Coins used on it are credited back. Each credit is recorded once against the order or delivery, so the same refund cannot be credited twice.',
        ],
      },
      {
        title: 'Loyalty points',
        paragraphs: [
          'Loyalty points are added automatically when an order is delivered: 1 point for every full ₹100 of the order. If the order is later returned, the points for it are removed.',
          'Points are a record of your buying activity. They are not money, they have no cash value, they cannot be transferred, and at present they cannot be redeemed against an order. If a redemption scheme is introduced, its terms will be published here first.',
          'Points are only ever added by the system on a verified delivery, or adjusted by an Admin with a recorded reason.',
        ],
      },
      {
        title: 'Corrections and misuse',
        paragraphs: [
          'If you think a Coins or points entry is wrong, contact us with the order number. We will check it against the ledger and correct a genuine error.',
          'We may reverse Coins or points that were credited by mistake or obtained by fraud or misuse, and will record the reason for doing so.',
        ],
      },
    ],
    ownerDecisions: [
      'Whether Coins ever expire (the software sets no expiry; none is stated here).',
      'Whether any promotional grant scheme (for example a signup grant) should be introduced, and on what published terms. No grant is offered today.',
      'Whether loyalty points will become redeemable, and on what terms.',
    ],
    related: ['retailer-terms', 'returns', 'suspension-termination'],
  },
};
