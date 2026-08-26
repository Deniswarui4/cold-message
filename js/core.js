/*
|--------------------------------------------------------------------------
| ColdMsgCore
|--------------------------------------------------------------------------
|
| Pure, dependency-free logic shared by:
|   - the web tool  (index.html)
|   - the extension (extension/content.js)
|
| No DOM access and no storage access in here.
|
*/

const ColdMsgCore = (() => {

    /*
    |--------------------------------------------------------------------------
    | CONSTANTS
    |--------------------------------------------------------------------------
    */

    const DEFAULT_SETTINGS = {
        price: "1500",
        currency: "KSh",
        tone: "friendly",
        senderName: ""
    };

    const BUSINESS_TYPES = [
        { value: "businesses", label: "Business", keywords: [] },
        { value: "salons", label: "Salon", keywords: ["salon", "beauty", "spa", "nails"] },
        { value: "barbershops", label: "Barbershop", keywords: ["barber"] },
        { value: "restaurants", label: "Restaurant", keywords: ["restaurant", "cafe", "caf\u00e9", "food", "pizza", "chicken", "hotel kitchen", "eatery"] },
        { value: "car hire businesses", label: "Car Hire", keywords: ["car hire", "car rental", "vehicle rental", "taxi", "cab"] },
        { value: "photographers", label: "Photography", keywords: ["photo", "studio"] },
        { value: "event businesses", label: "Events", keywords: ["event", "party", "decor"] },
        { value: "Airbnbs", label: "Airbnb", keywords: ["airbnb", "guest house", "lodging", "holiday", "apartments", "villa", "cottage"] },
        { value: "hardware businesses", label: "Hardware", keywords: ["hardware", "building materials"] },
        { value: "boutiques", label: "Boutique", keywords: ["boutique", "clothing", "fashion", "apparel", "shoes", "shop"] },
        { value: "cleaning businesses", label: "Cleaning", keywords: ["cleaning", "cleaners", "laundry"] },
        { value: "driving schools", label: "Driving School", keywords: ["driving school"] },
        { value: "contractors", label: "Contractor", keywords: ["contractor", "construction", "builders", "plumbing", "electrical", "welding", "fencing"] },
        { value: "real estate businesses", label: "Real Estate", keywords: ["real estate", "property", "realtor", "land"] },
        { value: "catering businesses", label: "Catering", keywords: ["catering", "caterers"] },
        { value: "gyms", label: "Gym", keywords: ["gym", "fitness", "crossfit", "yoga"] }
    ];

    const WEBSITE_OPTIONS = [
        { value: "none", label: "No website" },
        { value: "outdated", label: "Outdated website" },
        { value: "existing", label: "Has website" }
    ];


    /*
    |--------------------------------------------------------------------------
    | PHONE HANDLING (Kenya-focused, tolerant of other +E.164 numbers)
    |--------------------------------------------------------------------------
    |
    | Accepts:
    |   0712345678          -> 254712345678
    |   712345678           -> 254712345678
    |   +254712345678       -> 254712345678
    |   254 712 345 678     -> 254712345678
    |   +447911123456       -> kept as-is (generic international)
    |
    */

    function normalizePhone(raw) {

        let phone = String(raw || "").trim();

        // Keep a leading + for explicit international numbers, strip the rest.
        const hadPlus = phone.startsWith("+");
        phone = phone.replace(/[^\d]/g, "");

        if (!phone) {
            return "";
        }

        if (hadPlus) {
            return phone;
        }

        // Kenyan local format.
        if (phone.startsWith("0")) {
            return "254" + phone.slice(1);
        }

        // Already international Kenyan.
        if (phone.startsWith("254")) {
            return phone;
        }

        // Bare mobile digits (712... or 112...).
        if (/^[17]\d{8}$/.test(phone)) {
            return "254" + phone;
        }

        return phone;

    }


    function validatePhone(raw) {

        const input = String(raw || "").trim();

        if (!input) {
            return { ok: false, error: "Enter a phone number." };
        }

        const cleaned = normalizePhone(input);

        if (!/^\d{8,15}$/.test(cleaned)) {
            return {
                ok: false,
                error: "That doesn't look like a valid number."
            };
        }

        // Kenyan mobile (WhatsApp-capable): 254 + 7XX/1XX + 8 digits.
        if (/^254[17]\d{8}$/.test(cleaned)) {
            return { ok: true, cleaned };
        }

        // Explicit international number (+44..., etc.).
        if (String(input).trim().startsWith("+") && cleaned.length >= 10 && cleaned.length <= 15) {
            return { ok: true, cleaned };
        }

        // Looks like a Kenyan landline (254 + area code), e.g. 020...
        if (/^254(2|3)\d{7,8}$/.test(cleaned)) {
            return {
                ok: false,
                error: "This looks like a landline \u2014 WhatsApp needs a mobile number."
            };
        }

        return {
            ok: false,
            error: "Use a Kenyan mobile like 0712345678 or +254712345678."
        };

    }


    function formatPhoneDisplay(phone) {

        const cleaned = String(phone || "").replace(/\D/g, "");

        // 254712345678 -> +254 712 345 678
        if (/^254[17]\d{8}$/.test(cleaned)) {
            return (
                "+254 " +
                cleaned.slice(3, 6) + " " +
                cleaned.slice(6, 9) + " " +
                cleaned.slice(9)
            );
        }

        return "+" + cleaned;

    }


    /*
    |--------------------------------------------------------------------------
    | OBSERVATION (the personalized "why I'm messaging you" line)
    |--------------------------------------------------------------------------
    */

    function getObservation(reviews, website) {

        if (website === "none") {

            const count = parseInt(reviews, 10);

            if (count > 0) {
                return (
                    "I noticed you already have " +
                    count.toLocaleString() +
                    " Google reviews but don't have a website yet."
                );
            }

            return "I noticed you don't have a website yet.";

        }


        if (website === "outdated") {
            return (
                "I noticed your current website could use " +
                "a fresh, mobile-friendly design."
            );
        }


        if (website === "existing") {
            return (
                "I noticed your business already has an online presence, " +
                "and I think a better website could help."
            );
        }

        return "";

    }


    /*
    |--------------------------------------------------------------------------
    | DISCOVERY LINE
    |--------------------------------------------------------------------------
    */

    function getDiscovery(data) {

        let line = "I came across " + data.business;

        if (data.location) {
            line += " while looking at " + data.type + " in " + data.location;
        } else {
            line += " while looking at " + data.type;
        }

        return line + ".";

    }


    /*
    |--------------------------------------------------------------------------
    | PRICE FORMATTING
    |--------------------------------------------------------------------------
    */

    function formatPrice(settings) {

        const amount = Number(String(settings.price).replace(/[^\d]/g, ""));

        if (!amount || amount <= 0) {
            return "";
        }

        const formatted = amount.toLocaleString();

        return settings.currency
            ? settings.currency + " " + formatted
            : formatted;

    }


    /*
    |--------------------------------------------------------------------------
    | TEMPLATES
    |--------------------------------------------------------------------------
    */

    const TEMPLATES = {

        friendly(data) {

            return (
`Hi \uD83D\uDC4B

${data.discovery} ${data.observation}

I build simple websites for businesses for ${data.price} one-time. I can make you a free sample first \u2014 no payment needed.

Can I send it over?`
            );

        },

        professional(data) {

            return (
`Hello,

I came across ${data.businessName} while researching ${data.type} ${data.locationPart}.

${data.observation}

I help businesses like yours get a modern, mobile-friendly website for a one-time fee of ${data.price}. Before any payment, I prepare a free sample homepage so you can judge the quality yourself.

Would it be alright if I sent over a sample?${data.signoff}`
            );

        },

        direct(data) {

            return (
`Hi! Is this ${data.businessName}?

I found you on Google Maps${data.locationPlain}. Quick question:

Would you want a simple website for your business for ${data.price}, paid once? I build a free sample first so you only move forward if you like it.

If yes, just reply YES and I'll send it.${data.signoff}`
            );

        }

    };


    /*
    |--------------------------------------------------------------------------
    | BUILD MESSAGE
    |--------------------------------------------------------------------------
    */

    function buildMessage(input, rawSettings) {

        const settings = Object.assign(
            {},
            DEFAULT_SETTINGS,
            rawSettings || {}
        );

        const business = String(input.business || "").trim();
        const type = String(input.type || "businesses").trim();
        const location = String(input.location || "").trim();

        const observation = getObservation(input.reviews, input.website);

        // Human-readable type ("salons" -> "salons" already plural; fine as-is).
        const locationPart = location ? `in ${location}` : "in your area";
        const locationPlain = location ? `, located in ${location}` : "";
        const signoff = settings.senderName
            ? `\n\n\u2014 ${settings.senderName}`
            : "";

        const data = {
            businessName: business,
            type,
            location,
            discovery: getDiscovery({ business, location, type }),
            observation,
            price: formatPrice(settings),
            locationPart,
            locationPlain,
            signoff
        };

        const template = TEMPLATES[settings.tone] || TEMPLATES.friendly;

        return template(data);

    }


    /*
    |--------------------------------------------------------------------------
    | WHATSAPP LINK
    |--------------------------------------------------------------------------
    */

    function waLink(phone, message) {
        return (
            "https://wa.me/" +
            phone +
            "?text=" +
            encodeURIComponent(message)
        );
    }


    /*
    |--------------------------------------------------------------------------
    | CATEGORY -> TYPE MATCHING (used by the Maps extension)
    |--------------------------------------------------------------------------
    */

    function matchTypeFromCategory(categoryText) {

        const text = String(categoryText || "").toLowerCase();

        if (!text) {
            return "businesses";
        }

        let best = null;
        let bestScore = 0;

        for (const entry of BUSINESS_TYPES) {

            for (const keyword of entry.keywords) {

                if (text.includes(keyword)) {

                    if (keyword.length > bestScore) {
                        best = entry.value;
                        bestScore = keyword.length;
                    }

                }

            }

        }

        return best || "businesses";

    }


    /*
    |--------------------------------------------------------------------------
    | EXPORTS
    |--------------------------------------------------------------------------
    */

    return {
        DEFAULT_SETTINGS,
        BUSINESS_TYPES,
        WEBSITE_OPTIONS,
        TEMPLATES,
        normalizePhone,
        validatePhone,
        formatPhoneDisplay,
        getObservation,
        getDiscovery,
        formatPrice,
        buildMessage,
        waLink,
        matchTypeFromCategory
    };

})();


/*
|--------------------------------------------------------------------------
| NODE EXPORT (testing only)
|--------------------------------------------------------------------------
*/

if (typeof module !== "undefined" && module.exports) {
    module.exports = ColdMsgCore;
}
