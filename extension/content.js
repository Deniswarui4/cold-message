/*
|--------------------------------------------------------------------------
| Maps Lead Messenger — content script
|--------------------------------------------------------------------------
|
| Depends on: ColdMsgCore (loaded first via manifest).
|
| - Detects when a business pane is open on Google Maps (SPA-safe).
| - Injects a "Message lead" action button next to Save/Share.
| - Opens a Shadow-DOM preview panel with scraped data + generated message.
|
*/

(() => {

    if (window.__coldMsgMapsLoaded) {
        return;
    }

    window.__coldMsgMapsLoaded = true;


    /*
    |--------------------------------------------------------------------------
    | CONSTANTS / STATE
    |--------------------------------------------------------------------------
    */

    const HOST_ID = "cold-msg-action-host";
    const PANEL_ID = "cold-msg-panel-host";

    const NAME_BLACKLIST =
        /^(results|maps|google maps|directions|your places)$/i;

    let panelBuilt = false;
    let panelEventsBound = false;
    let panelEls = null;   // refs to panel internals
    let selfModifying = false;  // prevents observer feedback loop
    let cachedRow = null;       // avoids re-climbing the DOM each check


    /*
    |--------------------------------------------------------------------------
    | DEBUG
    |--------------------------------------------------------------------------
    |
    | Enable with:  localStorage.setItem("cm_debug", "1")  in the Maps tab,
    | then reload. Logs appear in the page console as [MapsLead].
    |
    */

    const DEBUG = (() => {

        try {
            return (
                localStorage.getItem("cm_debug") === "1" ||
                /[?&]coldmsg_debug/.test(location.search)
            );
        } catch (error) {
            return false;
        }

    })();

    function dbg(...args) {

        if (DEBUG) {
            console.log("[MapsLead]", ...args);
        }

    }


    /*
    |--------------------------------------------------------------------------
    | STORAGE (chrome.storage.local mirrors the web tool's localStorage keys)
    |--------------------------------------------------------------------------
    */

    function storageGet(key, fallback) {

        return new Promise(resolve => {

            if (!chrome || !chrome.storage) {
                resolve(fallback);
                return;
            }

            chrome.storage.local.get([key], result => {

                if (result && result[key] !== undefined) {
                    resolve(result[key]);
                } else {
                    resolve(fallback);
                }

            });

        });

    }


    function storageSet(key, value) {

        return new Promise(resolve => {

            if (!chrome || !chrome.storage) {
                resolve();
                return;
            }

            chrome.storage.local.set(
                { [key]: value },
                () => resolve()
            );

        });

    }


    async function getSettings() {

        const saved = await storageGet("cm_settings", {});

        return Object.assign(
            {},
            ColdMsgCore.DEFAULT_SETTINGS,
            saved || {}
        );

    }


    async function getLeads() {
        return (await storageGet("cm_leads_ext", [])) || [];
    }


    async function saveLeads(leads) {
        await storageSet("cm_leads_ext", leads.slice(0, 500));
    }


    async function findLeadByPhone(phone) {

        const target = String(phone || "").replace(/\D/g, "");

        if (!target) {
            return null;
        }

        const leads = await getLeads();

        return leads.find(l => l.phone === target) || null;

    }


    async function recordLead(lead, status) {

        const leads = await getLeads();

        const duplicateIndex = leads.findIndex(
            l => l.phone === lead.phone
        );

        const record = Object.assign(
            {
                id: "lead_" + Date.now() + "_" +
                    Math.random().toString(36).slice(2, 8),
                business: "",
                phone: "",
                phoneDisplay: "",
                location: "",
                type: "businesses",
                reviews: "",
                website: "none",
                message: "",
                status,
                source: "maps",
                date: new Date().toISOString()
            },
            lead,
            { status, source: "maps" }
        );

        if (duplicateIndex >= 0) {

            leads[duplicateIndex] = Object.assign(
                {},
                leads[duplicateIndex],
                record
            );

        } else {

            leads.unshift(record);

        }

        await saveLeads(leads);

        return record;

    }


    /*
    |--------------------------------------------------------------------------
    | SCRAPING
    |--------------------------------------------------------------------------
    */

    function locationFromAddress(address) {

        if (!address) {
            return "";
        }

        let parts = address
            .split(",")
            .map(s => s.trim())
            .filter(Boolean);

        // Drop Plus Codes like "QRCJ+5J".
        parts = parts.filter(
            p => !/^[A-Z0-9]{2,8}\+[A-Z0-9]{2,3}$/.test(p.replace(/\s/g, ""))
        );

        // Drop country.
        if (parts.length > 1 && /^kenya$/i.test(parts[parts.length - 1])) {
            parts.pop();
        }

        if (!parts.length) {
            return "";
        }

        // Town is usually the last remaining segment.
        return parts[parts.length - 1];

    }


    function scrapeBusiness() {

        /*
        | Place panes are identified by their action chips, which carry
        | data-item-id attributes (address / phone / authority). These only
        | exist when a place is open — search result cards don't have them.
        | We deliberately do NOT scope this to div[role="main"]: on search
        | pages the first role=main can be the results feed, not the pane.
        */

        const signal = document.querySelector(
            '[data-item-id^="address"], ' +
            '[data-item-id^="phone"], ' +
            'a[data-item-id^="authority"]'
        );

        if (!signal) {
            dbg("no place signals (data-item-id) found");
            return null;
        }

        // Prefer the pane ancestor if it exists, but fall back to document.
        const pane =
            signal.closest('[role="main"], [role="complementary"]') ||
            null;

        const scope = pane || document;


        /* ---- BUSINESS NAME ---- */

        let name = "";

        const nameCandidates = scope.querySelectorAll(
            'h1, [role="heading"][aria-level="1"], .DUwDvf'
        );

        for (const el of nameCandidates) {

            const text = (el.textContent || "").trim();

            if (
                text &&
                text.length >= 2 &&
                text.length <= 150 &&
                !NAME_BLACKLIST.test(text)
            ) {
                name = text;
                break;
            }

        }

        if (!name) {
            dbg("place signals found but no usable h1");
            return null;
        }


        /* ---- PHONE ---- */

        let phoneRaw = "";

        const phoneEl = scope.querySelector(
            'button[data-item-id^="phone"], [data-item-id^="phone"]'
        );

        if (phoneEl) {

            phoneRaw =
                phoneEl.getAttribute("aria-label") ||
                phoneEl.textContent ||
                "";

            phoneRaw = phoneRaw
                .replace(/^phone:\s*/i, "")
                .trim();

        }


        /* ---- ADDRESS ---- */

        let address = "";

        const addressEl = scope.querySelector(
            'button[data-item-id^="address"], [data-item-id^="address"]'
        );

        if (addressEl) {

            address =
                addressEl.getAttribute("aria-label") ||
                addressEl.textContent ||
                "";

            address = address
                .replace(/^address:\s*/i, "")
                .trim();

        }


        /* ---- WEBSITE ---- */

        const siteEl = scope.querySelector(
            'a[data-item-id^="authority"]'
        );

        const websiteUrl = siteEl ? siteEl.href : "";


        /* ---- REVIEWS ---- */

        let reviews = "";

        const ratingEl = scope.querySelector(".F7nice");

        if (ratingEl) {

            const match =
                ratingEl.textContent.match(/\(([\d,.]+)\)/);

            if (match) {
                reviews = match[1].replace(/[,.]/g, "");
            }

        }


        if (!reviews) {

            const starsImg = scope.querySelector(
                'div[role="img"][aria-label*="eview"]'
            );

            if (starsImg) {

                const match =
                    starsImg
                        .getAttribute("aria-label")
                        .match(/([\d,.]+)/);

                if (match) {
                    reviews = match[1].replace(/[,.]/g, "");
                }

            }

        }


        /* ---- CATEGORY ---- */

        const categoryEl =
            scope.querySelector(
                'button[jsaction*="pane.categories"]'
            ) ||
            scope.querySelector("button.DkEaL");

        const category =
            categoryEl ? categoryEl.textContent.trim() : "";

        dbg("scraped:", {
            name, phoneRaw, address, websiteUrl, reviews, category
        });


        return {
            name,
            phoneRaw,
            address,
            websiteUrl,
            reviews,
            category
        };

    }


    function buildLeadFromScrape(scraped) {

        const phoneCheck =
            ColdMsgCore.validatePhone(scraped.phoneRaw || "");

        return {
            business: scraped.name,
            phone: phoneCheck.ok ? phoneCheck.cleaned : "",
            phoneDisplay: phoneCheck.ok
                ? ColdMsgCore.formatPhoneDisplay(phoneCheck.cleaned)
                : "",
            location: locationFromAddress(scraped.address),
            type: ColdMsgCore.matchTypeFromCategory(scraped.category),
            reviews: scraped.reviews,
            website: scraped.websiteUrl ? "existing" : "none",
            categoryText: scraped.category
        };

    }


    /*
    |--------------------------------------------------------------------------
    | ACTION BUTTON INJECTION
    |--------------------------------------------------------------------------
    */

    function findActionRow() {

        /*
        | The actions strip (Directions / Save / Nearby / Send to phone /
        | Share). We locate it via the Share or Directions button anywhere
        | in the document — matching either the aria-label or the visible
        | label text — then climb to the container holding the whole strip.
        */

        const buttons =
            Array.from(document.querySelectorAll("button"));

        const labelText = b =>
            (b.textContent || "").trim().toLowerCase();

        const labelAttr = b =>
            (b.getAttribute("aria-label") || "").trim().toLowerCase();

        const anchor =
            buttons.find(b =>
                /^share/.test(labelAttr(b)) ||
                labelText(b) === "share"
            ) ||
            buttons.find(b =>
                /^directions/.test(labelAttr(b)) ||
                labelText(b) === "directions"
            );

        if (!anchor) {
            dbg("no share/directions anchor button found");
            return null;
        }

        let el = anchor.parentElement;

        for (let hops = 0; hops < 5 && el && el.tagName !== "BODY"; hops++) {

            const count = el.querySelectorAll("button").length;

            if (count >= 3 && count <= 8) {

                // All strip labels are short ("Save", "Share", ...).
                const texts = Array.from(el.querySelectorAll("button"))
                    .map(labelText)
                    .filter(Boolean);

                if (texts.every(t => t.length <= 25)) {
                    dbg("action row found at hop", hops, el);
                    return el;
                }

            }

            el = el.parentElement;

        }

        dbg("row not confirmed — using share button's parent");
        return anchor.parentElement;

    }


    function createActionButton(floating) {

        const host = document.createElement("div");
        host.id = HOST_ID;

        const shadow = host.attachShadow({ mode: "open" });

        const style = document.createElement("style");

        style.textContent = floating ?

            `
            :host { all: initial; }
            * { box-sizing: border-box; }
            .btn {
                position: fixed;
                right: 18px;
                bottom: 24px;
                z-index: 2147483000;
                display: flex;
                align-items: center;
                gap: 8px;
                background: #25d366;
                color: #fff;
                border: none;
                border-radius: 999px;
                padding: 12px 18px;
                font: 700 14px Roboto, Arial, sans-serif;
                cursor: pointer;
                box-shadow: 0 4px 16px rgba(0,0,0,.28);
            }
            .btn:hover { filter: brightness(1.05); }
            `

            :

            `
            :host { all: initial; }
            * { box-sizing: border-box; }
            .wrap {
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                min-width: 62px;
                margin: 6px;
            }
            .btn {
                width: 48px;
                height: 48px;
                display: flex;
                align-items: center;
                justify-content: center;
                background: #fff;
                border: 1px solid #dadce0;
                border-radius: 16px;
                font-size: 22px;
                cursor: pointer;
                box-shadow: 0 1px 2px rgba(60,64,67,.3);
            }
            .btn:hover {
                background: #f1f3f4;
            }
            .label {
                margin-top: 6px;
                font: 500 11px Roboto, Arial, sans-serif;
                color: #202124;
                white-space: nowrap;
            }
            `;

        shadow.appendChild(style);

        const btn = document.createElement("button");
        btn.className = "btn";
        btn.title = "Generate a WhatsApp cold message for this business";
        btn.innerHTML = "<span>\uD83D\uDCAC</span>";

        const label = document.createElement("span");
        label.className = floating ? "" : "label";

        if (floating) {
            label.textContent = "Message this lead \u2192";
            btn.appendChild(label);
        } else {
            label.textContent = "Message";
            shadow.appendChild(btn);
            shadow.appendChild(label);
        }

        btn.addEventListener("click", onActionClick);

        if (floating) {
            shadow.appendChild(btn);
        }

        return host;

    }


    function removeActionButton() {

        const existing =
            document.getElementById(HOST_ID);

        if (existing) {
            existing.remove();
        }

    }


    function isVisiblyRendered(el) {

        try {
            const rect = el.getBoundingClientRect();
            return rect.width > 10 && rect.height > 10;
        } catch (error) {
            return false;
        }

    }


    function ensureActionButton() {

        /*
        | If a button already exists and is visible, we're done —
        | no need to re-scrape or re-inject. This prevents the
        | flicker loop caused by MutationObserver + DOM changes.
        */

        const existing =
            document.getElementById(HOST_ID);

        if (existing && isVisiblyRendered(existing)) {
            return;
        }


        const scraped = scrapeBusiness();


        if (!scraped) {
            removeActionButton();
            injectCount = 0;
            nextCheckAt = 0;
            return;
        }


        if (existing) {
            removeActionButton();
        }


        const row = findActionRow();

        if (row) {

            const host = createActionButton(false);
            row.appendChild(host);

            injectCount++;
            nextCheckAt = Date.now() + GRACE_MS;

            dbg("button injected into row (attempt", injectCount, ")");

            /*
            | Self-heal: if Maps' layout swallows the injected button
            | (zero size / hidden), fall back to the floating pill
            | after a short delay.
            */

            setTimeout(() => {

                if (!isVisiblyRendered(host)) {
                    dbg("injected button not visible — using floating pill");
                    removeActionButton();

                    const fallback = createActionButton(true);
                    fallback.__floating = true;
                    document.documentElement.appendChild(fallback);
                }

            }, 800);

            return;

        }


        // No recognizable row — use the floating pill.
        if (existing && existing.__floating && isVisiblyRendered(existing)) {
            return;
        }

        dbg("no action row — floating pill");

        const host = createActionButton(true);
        host.__floating = true;
        document.documentElement.appendChild(host);

        injectCount++;
        nextCheckAt = Date.now() + GRACE_MS;

    }


    /*
    |--------------------------------------------------------------------------
    | PREVIEW PANEL (Shadow DOM)
    |--------------------------------------------------------------------------
    */

    function buildPanel() {

        if (panelBuilt) {
            return;
        }

        panelBuilt = true;

        const host = document.createElement("div");
        host.id = PANEL_ID;

        const shadow = host.attachShadow({ mode: "open" });

        const style = document.createElement("style");

        style.textContent = `

:host {
    all: initial;
    font-family: Roboto, Arial, sans-serif;
}

* { box-sizing: border-box; }

.overlay {
    position: fixed;
    inset: 0;
    z-index: 2147483600;
    background: rgba(32,33,36,.35);
}

.panel {
    position: fixed;
    top: 16px;
    right: 16px;
    z-index: 2147483601;
    width: 380px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    background: #fff;
    border-radius: 14px;
    box-shadow: 0 12px 40px rgba(0,0,0,.30);
    padding: 18px;
}

.head {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 4px;
}

.title {
    flex: 1;
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    color: #111827;
    line-height: 1.3;
    overflow-wrap: anywhere;
}

.close {
    flex-shrink: 0;
    border: 0;
    background: none;
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
    color: #6b7280;
    padding: 4px;
}

.category {
    color: #6b7280;
    font-size: 12px;
    margin: 0 0 14px;
}

.grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
}

.field { min-width: 0; }

.field.wide { grid-column: 1 / -1; }

label {
    display: block;
    font-size: 11px;
    font-weight: 700;
    color: #374151;
    margin-bottom: 4px;
    text-transform: uppercase;
    letter-spacing: .03em;
}

input, select, textarea {
    width: 100%;
    padding: 9px 10px;
    border: 1px solid #d1d5db;
    border-radius: 8px;
    font-size: 13.5px;
    outline: none;
    background: #fff;
    font-family: inherit;
}

input:focus, select:focus, textarea:focus {
    border-color: #111827;
}

input.invalid {
    border-color: #dc2626;
    background: #fef2f2;
}

textarea {
    min-height: 150px;
    resize: vertical;
    line-height: 1.5;
}

.error {
    color: #dc2626;
    font-size: 11.5px;
    margin-top: 3px;
    min-height: 14px;
}

.warning {
    background: #fef3c7;
    border: 1px solid #f59e0b;
    color: #92400e;
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 12px;
    line-height: 1.45;
    margin-top: 10px;
}

.hidden { display: none; }

.msghead {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-top: 12px;
}

.regen {
    border: 0;
    background: none;
    color: #2563eb;
    font-size: 11.5px;
    cursor: pointer;
    text-decoration: underline;
    padding: 0;
}

.actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin-top: 12px;
}

.btn {
    border: 0;
    border-radius: 8px;
    padding: 12px;
    font-size: 14px;
    font-weight: 700;
    text-align: center;
    cursor: pointer;
}

.send { background: #25d366; color: #fff; }
.copy { background: #e5e7eb; color: #111827; }

.status {
    text-align: center;
    font-size: 12px;
    color: #6b7280;
    margin-top: 10px;
    min-height: 15px;
}

@media (max-width: 480px) {
    .grid { grid-template-columns: 1fr; }
}
`;

        shadow.appendChild(style);

        const overlay = document.createElement("div");
        overlay.className = "overlay hidden";

        const panel = document.createElement("div");
        panel.className = "panel hidden";

        panel.innerHTML = `

<div class="head">
    <h3 class="title"></h3>
    <button class="close" title="Close">\u2715</button>
</div>

<p class="category"></p>

<div class="grid">

    <div class="field wide">
        <label>Phone *</label>
        <input class="f-phone" placeholder="0712345678" inputmode="tel">
        <span class="error e-phone"></span>
    </div>

    <div class="field">
        <label>Location</label>
        <input class="f-location">
    </div>

    <div class="field">
        <label>Type</label>
        <select class="f-type"></select>
    </div>

    <div class="field">
        <label>Google reviews</label>
        <input class="f-reviews" type="number" min="0">
    </div>

    <div class="field">
        <label>Website</label>
        <select class="f-website"></select>
    </div>

</div>

<div class="msghead">
    <label>Message</label>
    <button class="regen">Regenerate</button>
</div>

<textarea class="f-message"></textarea>

<div class="warning hidden"></div>

<div class="actions">
    <button class="btn copy">📋 Copy</button>
    <button class="btn send">🟢 WhatsApp</button>
</div>

<div class="status"></div>
`;

        shadow.appendChild(overlay);
        shadow.appendChild(panel);
        document.documentElement.appendChild(host);


        /* ---- fill selects from shared core ---- */

        panel.querySelector(".f-type").innerHTML =
            ColdMsgCore.BUSINESS_TYPES.map(t =>
                `<option value="${t.value}">${t.label}</option>`
            ).join("");

        panel.querySelector(".f-website").innerHTML =
            ColdMsgCore.WEBSITE_OPTIONS.map(o =>
                `<option value="${o.value}">${o.label}</option>`
            ).join("");


        panelEls = {
            host,
            overlay,
            panel,
            title: panel.querySelector(".title"),
            category: panel.querySelector(".category"),
            phone: panel.querySelector(".f-phone"),
            phoneError: panel.querySelector(".e-phone"),
            location: panel.querySelector(".f-location"),
            type: panel.querySelector(".f-type"),
            reviews: panel.querySelector(".f-reviews"),
            website: panel.querySelector(".f-website"),
            message: panel.querySelector(".f-message"),
            warning: panel.querySelector(".warning"),
            sendBtn: panel.querySelector(".send"),
            copyBtn: panel.querySelector(".copy"),
            regenBtn: panel.querySelector(".regen"),
            closeBtn: panel.querySelector(".close"),
            status: panel.querySelector(".status")
        };


        overlay.addEventListener("click", closePanel);
        panelEls.closeBtn.addEventListener("click", closePanel);

    }


    function currentPanelLead() {

        return {
            business: panelEls.title.textContent,
            phone: panelEls.phone.value.trim(),
            phoneDisplay: "",
            location: panelEls.location.value.trim(),
            type: panelEls.type.value,
            reviews: panelEls.reviews.value.trim(),
            website: panelEls.website.value
        };

    }


    async function refreshWarning() {

        const lead = currentPanelLead();
        const existing = await findLeadByPhone(lead.phone);

        if (!existing) {
            panelEls.warning.classList.add("hidden");
            return;
        }

        const when =
            new Date(existing.date).toLocaleDateString();

        panelEls.warning.textContent =
            `\u26A0\uFE0F You already messaged this number for ` +
            `"${existing.business}" on ${when}.`;

        panelEls.warning.classList.remove("hidden");

    }


    function regenerateFromPanel(settings) {

        const lead = currentPanelLead();
        const message = ColdMsgCore.buildMessage(lead, settings);

        panelEls.message.value = message;

    }


    async function openPanel() {

        buildPanel();
        bindPanelEvents();

        const scraped = scrapeBusiness();

        if (!scraped) {
            return;
        }

        const lead = buildLeadFromScrape(scraped);
        const settings = await getSettings();

        panelEls.host.style.display = "block";
        panelEls.overlay.classList.remove("hidden");
        panelEls.panel.classList.remove("hidden");
        panelEls.status.textContent = "";
        panelEls.phoneError.textContent = "";
        panelEls.phone.classList.remove("invalid");


        panelEls.title.textContent = lead.business;
        panelEls.category.textContent =
            scraped.category || "Google Maps listing";

        panelEls.phone.value = scraped.phoneRaw;
        panelEls.location.value = lead.location;
        panelEls.type.value = lead.type;
        panelEls.reviews.value = scraped.reviews;
        panelEls.website.value = lead.website;

        regenerateFromPanel(settings);
        refreshWarning();

    }


    function closePanel() {

        if (!panelBuilt) {
            return;
        }

        panelEls.overlay.classList.add("hidden");
        panelEls.panel.classList.add("hidden");
        panelEls.host.style.display = "none";

    }


    function bindPanelEvents() {

        if (!panelBuilt || panelEventsBound || !panelEls) {
            return;
        }

        panelEventsBound = true;


        /* Field changes regenerate the message live. */

        [panelEls.location, panelEls.type,
         panelEls.reviews, panelEls.website]
            .forEach(el =>
                el.addEventListener("change", async () => {
                    regenerateFromPanel(await getSettings());
                })
            );


        /* Phone changes: revalidate + dedupe warning. */

        panelEls.phone.addEventListener("input", () => {
            panelEls.phoneError.textContent = "";
            panelEls.phone.classList.remove("invalid");
        });

        panelEls.phone.addEventListener("change", refreshWarning);


        /* Copy */

        panelEls.copyBtn.addEventListener("click", async () => {

            const text = panelEls.message.value;

            try {

                await navigator.clipboard.writeText(text);
                panelEls.status.textContent = "Copied \u2713";

                const lead = currentPanelLead();
                const check = ColdMsgCore.validatePhone(lead.phone);

                if (check.ok) {

                    await recordLead(
                        Object.assign({}, lead, {
                            phone: check.cleaned,
                            phoneDisplay: ColdMsgCore.formatPhoneDisplay(check.cleaned),
                            message: text
                        }),
                        "copied"
                    );

                    refreshWarning();

                }

            } catch (error) {
                panelEls.status.textContent =
                    "Couldn't copy \u2014 select the text manually.";
            }

        });


        /* Send via WhatsApp */

        panelEls.sendBtn.addEventListener("click", async () => {

            const lead = currentPanelLead();
            const check = ColdMsgCore.validatePhone(lead.phone);

            if (!check.ok) {
                panelEls.phoneError.textContent = check.error;
                panelEls.phone.classList.add("invalid");
                return;
            }


            const url =
                ColdMsgCore.waLink(
                    check.cleaned,
                    panelEls.message.value
                );

            window.open(url, "_blank");

            panelEls.status.textContent =
                "Opening WhatsApp \u2014 lead saved \u2713";

            await recordLead(
                Object.assign({}, lead, {
                    phone: check.cleaned,
                    phoneDisplay: ColdMsgCore.formatPhoneDisplay(check.cleaned),
                    message: panelEls.message.value
                }),
                "sent"
            );

            refreshWarning();

        });

        panelEls.regenBtn.addEventListener("click", async () => {
            regenerateFromPanel(await getSettings());
            panelEls.status.textContent = "";
        });

    }


    async function onActionClick() {
        await openPanel();
    }


    /*
    |--------------------------------------------------------------------------
    | OBSERVER (SPA-safe pane detection)
    |--------------------------------------------------------------------------
    |
    | Uses both a MutationObserver (for rapid navigation) and a polling
    | timer (for stability). After a successful injection, all checks
    | are suppressed for a grace period to prevent flicker from Maps'
    | own DOM animations.
    |
    */

    let scheduled = null;
    let nextCheckAt = 0;        // timestamp: don't re-check before this
    let injectCount = 0;        // how many times we've injected (caps retries)

    const GRACE_MS = 4000;      // skip checks for 4s after injection
    const POLL_MS = 3000;       // polling fallback every 3s
    const MAX_RETRIES = 15;     // give up re-injecting after this many


    function shouldCheck() {

        return (
            Date.now() >= nextCheckAt &&
            injectCount < MAX_RETRIES &&
            !selfModifying
        );

    }


    function scheduleCheck() {

        if (scheduled) {
            return;
        }

        scheduled = setTimeout(() => {

            scheduled = null;

            try {
                ensureActionButton();
            } catch (error) {
                /* never break Maps */
            }

        }, 400);

    }


    function startPolling() {

        setInterval(() => {

            if (shouldCheck()) {
                scheduleCheck();
            }

        }, POLL_MS);

    }


    function startObserver() {

        const observer =
            new MutationObserver(mutations => {

                if (!shouldCheck()) {
                    return;
                }

                // Skip mutations that only touch our own elements.
                const dominated = mutations.some(m => {

                    let node = m.target;

                    for (let i = 0; i < 8 && node; i++) {

                        if (node.id === HOST_ID || node.id === PANEL_ID) {
                            return true;
                        }

                        node = node.parentElement;

                    }

                    return false;

                });

                if (!dominated) {
                    scheduleCheck();
                }

            });

        observer.observe(document.body, {
            childList: true,
            subtree: true
        });

        dbg("content script booted (debug on)");

        scheduleCheck();
        startPolling();

    }


    /*
    |--------------------------------------------------------------------------
    | BOOT
    |--------------------------------------------------------------------------
    */

    startObserver();

})();
